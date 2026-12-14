use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use miniz_oxide::inflate::decompress_to_vec_with_limit;
use serde::{Deserialize, Serialize};
use serde_cbor_2::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const MAX_BLOB: usize = 1024 * 1024;

#[derive(Deserialize, Serialize)]
struct PrfValues {
    first: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    second: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExtensionInputs {
    read_large_blob: bool,
    prf: Option<PrfValues>,
}

#[derive(Serialize, Default)]
pub struct ExtensionResults {
    #[serde(skip_serializing_if = "Option::is_none")]
    blob: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    prf: Option<PrfValues>,
}

fn salt(input: &str) -> Option<Value> {
    let data = URL_SAFE_NO_PAD.decode(input).ok()?;
    let hash = Sha256::new()
        .chain_update(b"WebAuthn PRF\0")
        .chain_update(data)
        .finalize();
    Some(Value::Bytes(hash.to_vec()))
}

impl ExtensionInputs {
    pub fn supported_by(mut self, names: &[String]) -> Self {
        self.read_large_blob &= names.iter().any(|name| name == "largeBlob");
        if !names.iter().any(|name| name == "prf") {
            self.prf = None;
        }
        self
    }

    pub fn encode(&self) -> Result<Option<Value>, ()> {
        let mut inputs = BTreeMap::new();
        if self.read_large_blob {
            let read = BTreeMap::from([(Value::Text("read".into()), Value::Bool(true))]);
            inputs.insert(Value::Text("largeBlob".into()), Value::Map(read));
        }
        if let Some(prf) = &self.prf {
            let mut values =
                BTreeMap::from([(Value::Text("first".into()), salt(&prf.first).ok_or(())?)]);
            if let Some(second) = &prf.second {
                values.insert(Value::Text("second".into()), salt(second).ok_or(())?);
            }
            let eval = BTreeMap::from([(Value::Text("eval".into()), Value::Map(values))]);
            inputs.insert(Value::Text("prf".into()), Value::Map(eval));
        }
        Ok((!inputs.is_empty()).then_some(Value::Map(inputs)))
    }

    pub fn results(&self, outputs: Option<Value>) -> Option<ExtensionResults> {
        let mut result = ExtensionResults::default();
        let Some(outputs) = outputs else {
            return Some(result);
        };
        let Value::Map(mut map) = outputs else {
            return None;
        };
        if self.read_large_blob
            && let Some(blob) = map.remove(&Value::Text("largeBlob".into()))
        {
            let Value::Map(mut fields) = blob else {
                return None;
            };
            let Value::Integer(size) = fields.remove(&Value::Text("originalSize".into()))? else {
                return None;
            };
            let Value::Bytes(bytes) = fields.remove(&Value::Text("blob".into()))? else {
                return None;
            };
            let size = usize::try_from(size).ok()?;
            if size > MAX_BLOB || bytes.len() > MAX_BLOB {
                return None;
            }
            let data = decompress_to_vec_with_limit(&bytes, size.max(1)).ok()?;
            if data.len() != size {
                return None;
            }
            result.blob = Some(URL_SAFE_NO_PAD.encode(data));
        }
        if let Some(request) = &self.prf
            && let Some(prf) = map.remove(&Value::Text("prf".into()))
        {
            let Value::Map(mut fields) = prf else {
                return None;
            };
            if let Some(results) = fields.remove(&Value::Text("results".into())) {
                let Value::Map(values) = results else {
                    return None;
                };
                let read = |name: &str| {
                    let Value::Bytes(bytes) = values.get(&Value::Text(name.into()))? else {
                        return None;
                    };
                    (bytes.len() == 32).then(|| URL_SAFE_NO_PAD.encode(bytes))
                };
                result.prf = Some(PrfValues {
                    first: read("first")?,
                    second: if request.second.is_some() {
                        Some(read("second")?)
                    } else {
                        None
                    },
                });
            }
        }
        Some(result)
    }
}
