use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, SecretKey, endpoint::presets};
use std::{collections::HashMap, error::Error, net::SocketAddr, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex, Semaphore, mpsc, oneshot},
    time::timeout,
};

const ALPN: &[u8] = b"agentic-vault/sync/2";
const LIMIT: usize = 14 << 20;
const INBOUND: u64 = 1 << 63;
const DEADLINE: Duration = Duration::from_secs(25);
type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
type Replies = Arc<Mutex<HashMap<u64, oneshot::Sender<Vec<u8>>>>>;
type Output = mpsc::Sender<(u64, EndpointId, Vec<u8>)>;

async fn exchange(endpoint: Endpoint, target: EndpointAddr, packet: Vec<u8>) -> Result<Vec<u8>> {
    let connection = endpoint.connect(target, ALPN).await?;
    let (mut send, mut recv) = connection.open_bi().await?;
    send.write_all(&packet).await?;
    send.finish()?;
    let reply = recv.read_to_end(LIMIT).await?;
    connection.close(0u32.into(), b"");
    Ok(reply)
}

async fn listen(endpoint: Endpoint, output: Output, replies: Replies) {
    let slots = Arc::new(Semaphore::new(4));
    let mut next = INBOUND;
    while let Some(incoming) = endpoint.accept().await {
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            incoming.refuse();
            continue;
        };
        next += 1;
        let id = next;
        let output = output.clone();
        let replies = replies.clone();
        tokio::spawn(async move {
            let _slot = slot;
            let _ = timeout(DEADLINE, async {
                let connection = incoming.await?;
                let peer = connection.remote_id();
                let (mut send, mut recv) = connection.accept_bi().await?;
                let packet = recv.read_to_end(LIMIT).await?;
                let (tx, rx) = oneshot::channel();
                replies.lock().await.insert(id, tx);
                output.send((id, peer, packet)).await?;
                let reply = rx.await?;
                if !reply.is_empty() {
                    send.write_all(&reply).await?;
                    send.finish()?;
                    connection.closed().await;
                }
                Ok::<_, Box<dyn Error + Send + Sync>>(())
            })
            .await;
            replies.lock().await.remove(&id);
        });
    }
}

#[tokio::main(worker_threads = 2)]
async fn main() -> Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!(
            "av-iroh/{} {}",
            env!("CARGO_PKG_VERSION"),
            std::str::from_utf8(ALPN)?
        );
        return Ok(());
    }
    let mut input = tokio::io::stdin();
    let mut key = [0; 32];
    input.read_exact(&mut key).await?;
    let mut args = std::env::args().skip(1);
    let mut builder = match args.next().as_deref() {
        Some("auto") => Endpoint::builder(presets::N0),
        Some("direct") => Endpoint::builder(presets::Minimal).relay_mode(RelayMode::Disabled),
        _ => return Err("missing network mode".into()),
    };
    if let Some(addr) = args.next() {
        builder = builder
            .clear_ip_transports()
            .bind_addr(addr.parse::<SocketAddr>()?)?;
    }
    let endpoint = builder
        .secret_key(SecretKey::from_bytes(&key))
        .alpns(vec![ALPN.to_vec()])
        .bind()
        .await?;
    key.fill(0);
    let mut stdout = tokio::io::stdout();
    stdout.write_all(endpoint.id().as_bytes()).await?;
    stdout.flush().await?;
    let (output, mut queue) = mpsc::channel::<(u64, EndpointId, Vec<u8>)>(8);
    tokio::spawn(async move {
        while let Some((id, peer, data)) = queue.recv().await {
            stdout.write_u64(id).await?;
            stdout.write_all(peer.as_bytes()).await?;
            stdout.write_u32(data.len() as u32).await?;
            stdout.write_all(&data).await?;
            stdout.flush().await?;
        }
        Ok::<_, std::io::Error>(())
    });
    let replies = Replies::default();
    tokio::spawn(listen(endpoint.clone(), output.clone(), replies.clone()));
    while let Ok(id) = input.read_u64().await {
        let mut peer = [0; 32];
        input.read_exact(&mut peer).await?;
        let mut direct = vec![0; input.read_u8().await? as usize];
        input.read_exact(&mut direct).await?;
        let size = input.read_u32().await? as usize;
        if size > LIMIT {
            return Err("oversized packet".into());
        }
        let mut data = vec![0; size];
        input.read_exact(&mut data).await?;
        if id >= INBOUND {
            if let Some(tx) = replies.lock().await.remove(&id) {
                let _ = tx.send(data);
            }
            continue;
        }
        let endpoint = endpoint.clone();
        let output = output.clone();
        tokio::spawn(async move {
            let Ok(peer) = EndpointId::from_bytes(&peer) else {
                return;
            };
            let mut target = EndpointAddr::new(peer);
            if !direct.is_empty() {
                let Ok(addr) = String::from_utf8_lossy(&direct).parse::<SocketAddr>() else {
                    return;
                };
                target = target.with_ip_addr(addr);
            }
            let reply = timeout(DEADLINE, exchange(endpoint, target, data))
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
            let _ = output.send((id, peer, reply)).await;
        });
    }
    endpoint.close().await;
    Ok(())
}
