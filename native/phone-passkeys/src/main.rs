mod extensions;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use extensions::{ExtensionInputs, ExtensionResults};
use qrcode::{Color, QrCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{self, Read};
use webauthn_authenticator_rs::{
    cable::connect_cable_authenticator,
    prelude::{PublicKeyCredential, RequestChallengeResponse, Url},
    types::{CableRequestType, CableState, EnrollSampleStatus},
    ui::UiCallback,
};

#[derive(Deserialize)]
struct Request {
    origin: String,
    #[serde(default, rename = "extensionInputs")]
    extension_inputs: ExtensionInputs,
    #[serde(flatten)]
    challenge: RequestChallengeResponse,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientData<'a> {
    r#type: &'static str,
    challenge: String,
    origin: &'a str,
    cross_origin: bool,
}

impl Request {
    fn client_data(&self) -> Option<Vec<u8>> {
        let origin = Url::parse(&self.origin).ok()?;
        let host = origin.domain()?;
        let options = &self.challenge.public_key;
        let rp = &options.rp_id;
        if origin.scheme() != "https"
            || origin.origin().ascii_serialization() != self.origin
            || rp.ends_with('.')
            || rp.split('.').any(|part| part.is_empty())
            || psl::domain_str(rp).is_none()
            || !(host == rp || host.ends_with(&format!(".{rp}")))
            || options.challenge.is_empty()
        {
            return None;
        }
        serde_json::to_vec(&ClientData {
            r#type: "webauthn.get",
            challenge: URL_SAFE_NO_PAD.encode(&options.challenge),
            origin: &self.origin,
            cross_origin: false,
        })
        .ok()
    }
}

#[derive(Debug)]
struct Phone;

impl UiCallback for Phone {
    fn request_pin(&self) -> Option<String> {
        None
    }
    fn request_touch(&self) {}
    fn processing(&self) {}
    fn fingerprint_enrollment_feedback(&self, _: u32, _: Option<EnrollSampleStatus>) {}
    fn cable_status_update(&self, _: CableState) {}

    fn cable_qr_code(&self, _: CableRequestType, url: String) {
        let Ok(code) = QrCode::new(url.as_bytes()) else {
            std::process::exit(1)
        };
        let pixels: String = code
            .to_colors()
            .into_iter()
            .map(|pixel| if pixel == Color::Dark { '1' } else { '0' })
            .collect();
        println!("{}", serde_json::json!({ "qr": pixels }));
    }

    fn dismiss_qr_code(&self) {
        println!(r#"{{"connected":true}}"#);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Assertion {
    #[serde(flatten)]
    credential: PublicKeyCredential,
    extension_results: ExtensionResults,
}

async fn authenticate(request: Request) -> Option<Assertion> {
    let data = request.client_data()?;
    let options = request.challenge.public_key;
    let rp_hash = Sha256::digest(options.rp_id.as_bytes());
    let allowed = options.allow_credentials.clone();
    let mut phone = connect_cable_authenticator(CableRequestType::GetAssertion, &Phone)
        .await
        .ok()?;
    let inputs = request
        .extension_inputs
        .supported_by(phone.get_info().extensions.as_deref().unwrap_or_default());
    let extensions = inputs.encode().ok()?;
    let (mut assertion, outputs) = tokio::task::block_in_place(|| {
        phone.perform_auth_with_extensions(Sha256::digest(&data).to_vec(), options, extensions)
    })
    .ok()?;
    let auth = &assertion.response.authenticator_data;
    if auth.len() < 37
        || auth[..32] != rp_hash[..]
        || auth[32] & 0x05 != 0x05
        || assertion.raw_id.is_empty()
        || (allowed.is_empty() && assertion.response.user_handle.is_none())
        || (!allowed.is_empty() && !allowed.iter().any(|key| key.id == assertion.raw_id))
    {
        return None;
    }
    assertion.response.client_data_json = data;
    Some(Assertion {
        credential: assertion,
        extension_results: inputs.results(outputs)?,
    })
}

#[tokio::main(worker_threads = 2)]
async fn main() {
    let Ok(request) = serde_json::from_reader(io::stdin().take(256 * 1024)) else {
        std::process::exit(1);
    };
    let Some(assertion) = authenticate(request).await else {
        std::process::exit(1);
    };
    println!("{}", serde_json::json!({ "assertion": assertion }));
}
