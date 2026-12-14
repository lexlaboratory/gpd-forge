//! Ephemeral local display. Never proxy a request to the hardware daemon.
use axum::{
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use axum_server::{tls_rustls::RustlsConfig, Handle};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    net::{Ipv4Addr, SocketAddr, TcpListener, UdpSocket},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};

const LIFE: Duration = Duration::from_secs(3600);
struct Feed {
    token: String,
    paired: bool,
    control: bool,
    born: Instant,
    last: Instant,
    value: Value,
    request: Option<(String, Instant)>,
    result: String,
}
type Bus = Arc<Mutex<Feed>>;
#[derive(Clone)]
struct Host {
    app: AppHandle,
    feed: Bus,
}
static SERVER: Mutex<Option<(Handle<SocketAddr>, Bus)>> = Mutex::new(None);
fn allowed(s: &str) -> bool {
    matches!(
        s,
        "gaming"
            | "windows"
            | "battery"
            | "gaming-battery"
            | "Auto"
            | "Balanced"
            | "Quiet"
            | "Aggressive"
            | "+1"
            | "-1"
    )
}
fn secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Sin generador seguro")?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}
impl Feed {
    fn exchange(&mut self, key: &str, action: &str) -> Result<Value, StatusCode> {
        if self.born.elapsed() > LIFE || key != self.token || self.token.is_empty() {
            return Err(StatusCode::UNAUTHORIZED);
        }
        if !self.paired {
            if action != "pair" || self.born.elapsed() > Duration::from_secs(120) {
                return Err(StatusCode::UNAUTHORIZED);
            }
            self.token = secret().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
            self.paired = true;
            return Ok(json!({"token":self.token}));
        }
        let fresh = self.last.elapsed() < Duration::from_secs(3);
        if action != "read" {
            if !self.control || !allowed(action) {
                return Err(StatusCode::FORBIDDEN);
            }
            if !fresh || self.request.is_some() {
                return Err(StatusCode::CONFLICT);
            }
            self.request = Some((action.to_owned(), Instant::now()));
            self.result = "Esperando confirmación en la GPD".into();
        }
        Ok(
            json!({"data":if fresh{&self.value}else{&Value::Null},"control":self.control,"status":self.result}),
        )
    }
}
async fn exchange(
    State(s): State<Host>,
    h: HeaderMap,
    Json(action): Json<String>,
) -> Result<Json<Value>, StatusCode> {
    let key = h.get("x-forge").and_then(|x| x.to_str().ok()).unwrap_or("");
    s.feed
        .lock()
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .exchange(key, &action)
        .map(Json)
}
fn asset(h: Host, path: String) -> Response {
    if let Some(a) = h.app.asset_resolver().get(path) {
        return ([("content-type",a.mime_type()),("cache-control","no-store"),("referrer-policy","no-referrer"),("content-security-policy","default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'")],a.bytes().to_vec()).into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}
async fn file(State(s): State<Host>, Path(p): Path<String>) -> Response {
    if !p
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        || ![".js", ".css", ".webp", ".png", ".svg"]
            .iter()
            .any(|e| p.ends_with(e))
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    asset(s, format!("assets/{p}"))
}
fn stop() {
    if let Some((handle, bus)) = SERVER.lock().unwrap().take() {
        if let Ok(mut f) = bus.lock() {
            f.token.clear();
            f.value = Value::Null
        }
        handle.shutdown();
    }
}
fn local() -> Option<Ipv4Addr> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("192.0.2.1:9").ok()?;
    match sock.local_addr().ok()?.ip() {
        std::net::IpAddr::V4(ip) if ip.is_private() => Some(ip),
        _ => None,
    }
}
#[tauri::command]
pub async fn forge_link(window: WebviewWindow, op: String, data: Value) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Ventana inválida".into());
    }
    match op.as_str() {
        "ip" => Ok(json!(local())),
        "stop" => {
            stop();
            Ok(Value::Null)
        }
        "start" => {
            let ip = data["ip"]
                .as_str()
                .and_then(|v| v.parse::<Ipv4Addr>().ok())
                .filter(|i| i.is_private() || i.is_loopback())
                .ok_or("Se requiere una IPv4 privada")?;
            let token = secret()?;

            let keys = rcgen::generate_simple_self_signed(vec![ip.to_string()])
                .map_err(|_| "Error TLS")?;
            let der = keys.cert.der().to_vec();
            let fingerprint = format!("{:X}", Sha256::digest(&der));
            let config = RustlsConfig::from_der(vec![der], keys.signing_key.serialize_der())
                .await
                .map_err(|_| "Certificado inválido")?;
            let sock = TcpListener::bind((ip, 0)).map_err(|_| "No se pudo abrir esa interfaz")?;
            sock.set_nonblocking(true)
                .map_err(|_| "No se pudo iniciar el canal")?;
            let addr = sock.local_addr().map_err(|_| "Sin dirección")?;
            let server =
                axum_server::from_tcp_rustls(sock, config).map_err(|_| "Error de escucha")?;
            let control = data["control"] == true;
            let feed = Arc::new(Mutex::new(Feed {
                token: token.clone(),
                paired: false,
                control,
                born: Instant::now(),
                last: Instant::now(),
                value: Value::Null,
                request: None,
                result: String::new(),
            }));
            let router = Router::new()
                .route(
                    "/",
                    get(|State(s): State<Host>| async move { asset(s, "link.html".into()) }),
                )
                .route("/assets/{file}", get(file))
                .route("/sync", post(exchange))
                .layer(DefaultBodyLimit::max(100))
                .with_state(Host {
                    app: window.app_handle().clone(),
                    feed: feed.clone(),
                });
            let handle = Handle::new();
            stop();
            let expiry = handle.clone();
            let pending = feed.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(120)).await;
                if pending.lock().unwrap().paired {
                    tokio::time::sleep(LIFE - Duration::from_secs(120)).await;
                }
                expiry.shutdown();
            });
            *SERVER.lock().unwrap() = Some((handle.clone(), feed.clone()));
            tauri::async_runtime::spawn(async move {
                let _ = server
                    .handle(handle)
                    .serve(router.into_make_service())
                    .await;
                feed.lock().unwrap().token.clear();
            });
            Ok(
                json!({"url":format!("https://{addr}/#{token}"),"fingerprint":fingerprint,"control":control}),
            )
        }
        "tick" => {
            let state = SERVER.lock().unwrap();
            let Some((_, bus)) = state.as_ref() else {
                return Ok(Value::Null);
            };
            let mut f = bus.lock().unwrap();
            let ttl = if f.paired { LIFE.as_secs() } else { 120 };
            if f.token.is_empty() || f.born.elapsed().as_secs() >= ttl {
                drop(f);
                drop(state);
                stop();
                return Ok(Value::Null);
            }
            f.last = Instant::now();
            f.value = data["reading"].clone();
            if let Some(res) = data["result"].as_str() {
                f.result = res.to_owned();
                f.request = None
            }
            if f.request
                .as_ref()
                .is_some_and(|(_, t)| t.elapsed().as_secs() >= 25)
            {
                f.request = None;
                f.result = "Solicitud caducada".into()
            }
            Ok(
                json!({"paired":f.paired,"left":ttl-f.born.elapsed().as_secs(),"request":f.request.as_ref().map(|(s,_)|s)}),
            )
        }
        _ => Err("Operación desconocida".into()),
    }
}
pub fn paired() -> bool {
    SERVER.lock().ok().is_some_and(|s| {
        s.as_ref().is_some_and(|(_, bus)| {
            bus.lock()
                .is_ok_and(|f| f.paired && f.born.elapsed() < LIFE)
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pairing_and_consent() {
        let mut f = Feed {
            token: "abc".into(),
            paired: false,
            control: false,
            born: Instant::now(),
            last: Instant::now(),
            value: Value::Null,
            request: None,
            result: String::new(),
        };
        assert!(f.exchange("abc", "read").is_err());
        let k = f.exchange("abc", "pair").unwrap()["token"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(f.exchange("abc", "read").is_err());
        assert!(f.exchange(&k, "read").is_ok());
        assert!(f.exchange(&k, "gaming").is_err());
        f.control = true;
        assert!(f.exchange(&k, "arbitrary").is_err());
        assert!(f.exchange(&k, "gaming").is_ok());
        assert!(f.exchange(&k, "+1").is_err());
        f.born -= LIFE;
        assert!(f.exchange(&k, "read").is_err());
    }
}
