use serde::{Deserialize, Serialize};
use serde_json::json;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;
const MAX_FRAME_LEN: usize = 65_536;
const COMMAND_QUEUE_CAP: usize = 64;
const STATUS_PROBE_TIMEOUT: Duration = Duration::from_millis(120);

#[derive(Debug, Clone, Copy)]
pub struct DiscordRpcConfig {
    pub default_client_id: &'static str,
    pub logo_url: &'static str,
    pub app_name: &'static str,
    pub small_text: &'static str,
    pub nonce_prefix: &'static str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DiscordActivityPayload {
    pub title: String,
    pub subtitle: Option<String>,
    pub poster_url: Option<String>,
    pub is_playing: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscordRpcStatus {
    pub enabled: bool,
    pub connected: bool,
    pub has_client_id: bool,
    pub message: String,
}

#[cfg(unix)]
type IpcStream = std::os::unix::net::UnixStream;
#[cfg(windows)]
type IpcStream = std::fs::File;

type ConnectFn = Arc<dyn Fn() -> Option<IpcStream> + Send + Sync>;

enum RpcCommand {
    ProbeStatus {
        client_id: String,
        reply: mpsc::SyncSender<bool>,
    },
    UpdateActivity {
        client_id: String,
        payload: DiscordActivityPayload,
    },
    ClearActivity,
    Disconnect,
    Shutdown,
}

struct RpcWorker {
    config: DiscordRpcConfig,
    connect: ConnectFn,
    connected_flag: Arc<AtomicBool>,
    stream: Option<IpcStream>,
    active_client_id: String,
    last_sent_key: String,
    last_sent_at: Option<Instant>,
    last_connect_attempt: Option<Instant>,
    nonce_counter: u64,
}

impl RpcWorker {
    fn set_connected(&self, connected: bool) {
        self.connected_flag.store(connected, Ordering::Relaxed);
    }

    fn run(mut self, rx: mpsc::Receiver<RpcCommand>) {
        while let Ok(cmd) = rx.recv() {
            match cmd {
                RpcCommand::ProbeStatus { client_id, reply } => {
                    if self.stream.is_none() || self.active_client_id != client_id {
                        self.try_connect(&client_id);
                    }
                    let _ = reply.try_send(self.stream.is_some());
                }
                RpcCommand::UpdateActivity { client_id, payload } => {
                    // Coalesce back-to-back activity updates so rapid scrubbing only sends the latest.
                    let mut latest_client_id = client_id;
                    let mut latest_payload = payload;
                    let mut trailing: Option<RpcCommand> = None;
                    while let Ok(next) = rx.try_recv() {
                        match next {
                            RpcCommand::UpdateActivity {
                                client_id: cid,
                                payload: p,
                            } => {
                                latest_client_id = cid;
                                latest_payload = p;
                            }
                            other => {
                                trailing = Some(other);
                                break;
                            }
                        }
                    }
                    self.handle_update_activity(&latest_client_id, &latest_payload);
                    if let Some(other) = trailing {
                        if self.handle_non_update(other) {
                            break;
                        }
                    }
                }
                other => {
                    if self.handle_non_update(other) {
                        break;
                    }
                }
            }
        }
        self.disconnect();
    }

    fn handle_non_update(&mut self, cmd: RpcCommand) -> bool {
        match cmd {
            RpcCommand::ProbeStatus { client_id, reply } => {
                if self.stream.is_none() || self.active_client_id != client_id {
                    self.try_connect(&client_id);
                }
                let _ = reply.try_send(self.stream.is_some());
                false
            }
            RpcCommand::ClearActivity => {
                self.clear_activity();
                false
            }
            RpcCommand::Disconnect => {
                self.disconnect();
                false
            }
            RpcCommand::Shutdown => true,
            RpcCommand::UpdateActivity { client_id, payload } => {
                self.handle_update_activity(&client_id, &payload);
                false
            }
        }
    }

    fn handle_update_activity(&mut self, client_id: &str, payload: &DiscordActivityPayload) {
        let pos_bucket = (payload.position_sec / 5.0).floor() as i64;
        let state_key = format!(
            "{}|{}|{}|{}",
            payload.title,
            payload.subtitle.as_deref().unwrap_or(""),
            payload.is_playing,
            if payload.is_playing { pos_bucket } else { -1 }
        );
        if self.last_sent_key == state_key {
            if let Some(ts) = self.last_sent_at {
                if ts.elapsed() < Duration::from_secs(12) {
                    return;
                }
            }
        }

        if self.stream.is_none() || self.active_client_id != client_id {
            if let Some(prev_attempt) = self.last_connect_attempt {
                if prev_attempt.elapsed() < Duration::from_secs(8)
                    && self.active_client_id == client_id
                {
                    return;
                }
            }
            if !self.try_connect(client_id) {
                return;
            }
        }

        self.nonce_counter += 1;
        let nonce = format!("{}-{}", self.config.nonce_prefix, self.nonce_counter);
        let pid = std::process::id();

        let state_text = match (&payload.subtitle, payload.is_playing) {
            (Some(sub), true) if !sub.trim().is_empty() => sub.clone(),
            (Some(sub), false) if !sub.trim().is_empty() => format!("Пауза • {}", sub),
            (_, true) => format!("Дивиться в {}", self.config.app_name),
            (_, false) => "На паузі".to_string(),
        };

        let large_image = payload
            .poster_url
            .as_deref()
            .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
            .unwrap_or(self.config.logo_url);

        let mut activity = json!({
            "type": 3,
            "details": truncate_discord(&payload.title, 120),
            "state": truncate_discord(&state_text, 120),
            "assets": {
                "large_image": large_image,
                "large_text": truncate_discord(&payload.title, 120),
                "small_image": self.config.logo_url,
                "small_text": self.config.small_text,
            }
        });

        if payload.is_playing && payload.duration_sec > 5.0 {
            let now_secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let start_ts = (now_secs - payload.position_sec.max(0.0) as i64).max(0);
            let remaining = (payload.duration_sec - payload.position_sec).max(0.0) as i64;
            let end_ts = now_secs + remaining;
            activity["timestamps"] = json!({
                "start": start_ts,
                "end": end_ts,
            });
        }

        let frame = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": activity,
            },
            "nonce": nonce,
        });

        if self.send_frame(OP_FRAME, &frame, true).is_ok() {
            self.last_sent_key = state_key;
            self.last_sent_at = Some(Instant::now());
        } else {
            self.stream = None;
            self.set_connected(false);
        }
    }

    fn clear_activity(&mut self) {
        self.last_sent_key.clear();
        self.last_sent_at = None;
        if self.stream.is_some() {
            self.nonce_counter += 1;
            let frame = json!({
                "cmd": "SET_ACTIVITY",
                "args": {
                    "pid": std::process::id(),
                    "activity": serde_json::Value::Null,
                },
                "nonce": format!("{}-clear-{}", self.config.nonce_prefix, self.nonce_counter),
            });
            if self.send_frame(OP_FRAME, &frame, false).is_err() {
                self.stream = None;
                self.set_connected(false);
            }
        }
    }

    fn disconnect(&mut self) {
        self.clear_activity();
        if self.stream.is_some() {
            let _ = self.send_frame(OP_CLOSE, &json!({}), false);
        }
        self.stream = None;
        self.active_client_id.clear();
        self.set_connected(false);
    }

    fn try_connect(&mut self, client_id: &str) -> bool {
        self.last_connect_attempt = Some(Instant::now());
        self.stream = None;
        self.set_connected(false);

        let Some(mut stream) = (self.connect)() else {
            return false;
        };

        let handshake = json!({
            "v": 1,
            "client_id": client_id,
        });

        if write_packet(&mut stream, OP_HANDSHAKE, &handshake).is_err() {
            return false;
        }
        if let Ok((op, _body)) = read_packet(&mut stream) {
            if op == OP_CLOSE {
                return false;
            }
        } else {
            return false;
        }

        self.stream = Some(stream);
        self.active_client_id = client_id.to_string();
        self.set_connected(true);
        true
    }

    fn send_frame(
        &mut self,
        op: u32,
        payload: &serde_json::Value,
        read_reply: bool,
    ) -> std::io::Result<()> {
        let stream = self
            .stream
            .as_mut()
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotConnected, "not connected"))?;
        write_packet(stream, op, payload)?;
        // On Windows synchronous named pipes, skip post-activity reads so the worker never stalls.
        #[cfg(unix)]
        if read_reply {
            let _ = read_packet(stream);
        }
        #[cfg(not(unix))]
        let _ = read_reply;
        Ok(())
    }
}

pub struct DiscordRpcState {
    config: DiscordRpcConfig,
    tx: mpsc::SyncSender<RpcCommand>,
    connected: Arc<AtomicBool>,
}

impl DiscordRpcState {
    pub fn new(config: DiscordRpcConfig) -> Self {
        Self::with_connector(config, Arc::new(open_discord_ipc))
    }

    fn with_connector(config: DiscordRpcConfig, connect: ConnectFn) -> Self {
        let (tx, rx) = mpsc::sync_channel::<RpcCommand>(COMMAND_QUEUE_CAP);
        let connected = Arc::new(AtomicBool::new(false));
        let worker = RpcWorker {
            config,
            connect,
            connected_flag: Arc::clone(&connected),
            stream: None,
            active_client_id: String::new(),
            last_sent_key: String::new(),
            last_sent_at: None,
            last_connect_attempt: None,
            nonce_counter: 0,
        };
        let _ = std::thread::Builder::new()
            .name("kfdx-discord-rpc".to_string())
            .spawn(move || worker.run(rx));

        Self {
            config,
            tx,
            connected,
        }
    }

    fn resolve_client_id<'a>(&'a self, client_id: &'a str) -> &'a str {
        let trimmed = client_id.trim();
        if trimmed.is_empty() {
            self.config.default_client_id
        } else {
            trimmed
        }
    }

    pub fn status(&self, enabled: bool, client_id: &str) -> DiscordRpcStatus {
        let trimmed = self.resolve_client_id(client_id);
        let has_client_id = !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit());
        if !enabled {
            return DiscordRpcStatus {
                enabled: false,
                connected: false,
                has_client_id,
                message: "Вимкнено".to_string(),
            };
        }
        if !has_client_id {
            return DiscordRpcStatus {
                enabled: true,
                connected: false,
                has_client_id: false,
                message: format!(
                    "Потрібен Discord Application ID (створіть додаток «{}» у Discord Developer Portal)",
                    self.config.app_name
                ),
            };
        }

        let (reply_tx, reply_rx) = mpsc::sync_channel(1);
        let connected = if self
            .tx
            .try_send(RpcCommand::ProbeStatus {
                client_id: trimmed.to_string(),
                reply: reply_tx,
            })
            .is_ok()
        {
            reply_rx
                .recv_timeout(STATUS_PROBE_TIMEOUT)
                .unwrap_or_else(|_| self.connected.load(Ordering::Relaxed))
        } else {
            self.connected.load(Ordering::Relaxed)
        };

        DiscordRpcStatus {
            enabled: true,
            connected,
            has_client_id: true,
            message: if connected {
                "Підключено до Discord".to_string()
            } else {
                "Discord не запущено або IPC недоступний".to_string()
            },
        }
    }

    pub fn update_activity(
        &self,
        enabled: bool,
        client_id: &str,
        payload: &DiscordActivityPayload,
    ) {
        if !enabled {
            self.clear_activity();
            return;
        }
        let trimmed = self.resolve_client_id(client_id);
        if trimmed.is_empty() || !trimmed.chars().all(|c| c.is_ascii_digit()) {
            return;
        }

        let _ = self.tx.try_send(RpcCommand::UpdateActivity {
            client_id: trimmed.to_string(),
            payload: payload.clone(),
        });
    }

    pub fn clear_activity(&self) {
        let _ = self.tx.try_send(RpcCommand::ClearActivity);
    }

    pub fn disconnect(&self) {
        let _ = self.tx.try_send(RpcCommand::Disconnect);
    }
}

impl Drop for DiscordRpcState {
    fn drop(&mut self) {
        let _ = self.tx.try_send(RpcCommand::Shutdown);
    }
}

fn truncate_discord(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

fn write_packet<W: Write>(w: &mut W, op: u32, payload: &serde_json::Value) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(payload)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let mut header = [0u8; 8];
    header[..4].copy_from_slice(&op.to_le_bytes());
    header[4..8].copy_from_slice(&(bytes.len() as u32).to_le_bytes());
    w.write_all(&header)?;
    w.write_all(&bytes)?;
    w.flush()
}

fn read_packet<R: Read>(r: &mut R) -> std::io::Result<(u32, Vec<u8>)> {
    let mut header = [0u8; 8];
    r.read_exact(&mut header)?;
    let op = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if len > MAX_FRAME_LEN {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Discord IPC frame too large",
        ));
    }
    let mut body = vec![0u8; len];
    if len > 0 {
        r.read_exact(&mut body)?;
    }
    Ok((op, body))
}

#[cfg(unix)]
fn open_discord_ipc() -> Option<IpcStream> {
    let mut dirs: Vec<String> = Vec::new();
    for env_key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
        if let Ok(val) = std::env::var(env_key) {
            if !val.trim().is_empty() {
                dirs.push(val);
            }
        }
    }
    dirs.push("/tmp".to_string());

    let subpaths = [
        "",
        "app/com.discordapp.Discord",
        "snap.discord",
        "snap.discord-canary",
    ];

    for dir in &dirs {
        let base = dir.trim_end_matches('/');
        for sub in &subpaths {
            for idx in 0..10 {
                let path = if sub.is_empty() {
                    format!("{}/discord-ipc-{}", base, idx)
                } else {
                    format!("{}/{}/discord-ipc-{}", base, sub, idx)
                };
                if let Ok(stream) = std::os::unix::net::UnixStream::connect(&path) {
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
                    let _ = stream.set_write_timeout(Some(Duration::from_millis(600)));
                    return Some(stream);
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn open_discord_ipc() -> Option<IpcStream> {
    use std::fs::OpenOptions;
    for idx in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{}", idx);
        if let Ok(file) = OpenOptions::new().read(true).write(true).open(&path) {
            return Some(file);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn test_config() -> DiscordRpcConfig {
        DiscordRpcConfig {
            default_client_id: "",
            logo_url: "https://example.com/logo.png",
            app_name: "KFDX",
            small_text: "KFDX Test",
            nonce_prefix: "kfdx-test",
        }
    }

    #[test]
    fn packet_framing_roundtrip_and_size_guard() {
        let mut buf = Vec::new();
        let payload = json!({ "cmd": "SET_ACTIVITY", "ok": true });
        write_packet(&mut buf, OP_FRAME, &payload).expect("write packet");

        let mut cursor = Cursor::new(buf);
        let (op, body) = read_packet(&mut cursor).expect("read packet");
        assert_eq!(op, OP_FRAME);
        let parsed: serde_json::Value = serde_json::from_slice(&body).expect("json body");
        assert_eq!(parsed, payload);

        let mut oversized = Vec::new();
        oversized.extend_from_slice(&OP_FRAME.to_le_bytes());
        oversized.extend_from_slice(&((MAX_FRAME_LEN + 1) as u32).to_le_bytes());
        let err = read_packet(&mut Cursor::new(oversized)).expect_err("must reject oversized frame");
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
    }

    #[test]
    fn truncate_discord_handles_ukrainian_utf8() {
        assert_eq!(truncate_discord("Привіт", 10), "Привіт");
        let long = "Тіні забутих предків — українська класика кіно";
        let truncated = truncate_discord(long, 12);
        assert_eq!(truncated.chars().count(), 12);
        assert!(truncated.ends_with('…'));
    }

    #[test]
    fn status_fast_path_validation() {
        let rpc = DiscordRpcState::with_connector(test_config(), Arc::new(|| None));
        let disabled = rpc.status(false, "123456");
        assert!(!disabled.enabled);
        assert!(!disabled.connected);
        assert!(disabled.has_client_id);

        let bad_id = rpc.status(true, "not-digits");
        assert!(bad_id.enabled);
        assert!(!bad_id.connected);
        assert!(!bad_id.has_client_id);
    }

    #[cfg(unix)]
    #[test]
    fn update_activity_is_non_blocking_against_slow_mock_socket() {
        let (client_end, mut server_end) =
            std::os::unix::net::UnixStream::pair().expect("unix socket pair");
        client_end
            .set_read_timeout(Some(Duration::from_millis(800)))
            .ok();
        client_end
            .set_write_timeout(Some(Duration::from_millis(800)))
            .ok();
        server_end
            .set_read_timeout(Some(Duration::from_millis(1200)))
            .ok();

        let server_handle = std::thread::spawn(move || {
            let (op_hs, hs_body) = read_packet(&mut server_end).expect("read handshake");
            assert_eq!(op_hs, OP_HANDSHAKE);
            let hs: serde_json::Value = serde_json::from_slice(&hs_body).unwrap();
            assert_eq!(hs["client_id"], "1234567890");
            std::thread::sleep(Duration::from_millis(250));
            write_packet(&mut server_end, OP_FRAME, &json!({ "evt": "READY" }))
                .expect("write ready");

            let (op_act, act_body) = read_packet(&mut server_end).expect("read activity");
            assert_eq!(op_act, OP_FRAME);
            let act: serde_json::Value = serde_json::from_slice(&act_body).unwrap();
            assert_eq!(act["cmd"], "SET_ACTIVITY");
            assert_eq!(act["args"]["activity"]["type"], 3);
            assert_eq!(act["args"]["activity"]["details"], "Тіні забутих предків");
            write_packet(&mut server_end, OP_FRAME, &json!({ "cmd": "SET_ACTIVITY" }))
                .expect("ack activity");
        });

        let client_cell = Arc::new(std::sync::Mutex::new(Some(client_end)));
        let cell_clone = Arc::clone(&client_cell);
        let rpc = DiscordRpcState::with_connector(
            test_config(),
            Arc::new(move || cell_clone.lock().unwrap().take()),
        );

        let payload = DiscordActivityPayload {
            title: "Тіні забутих предків".to_string(),
            subtitle: Some("Український дубляж".to_string()),
            poster_url: Some("https://example.com/poster.jpg".to_string()),
            is_playing: true,
            position_sec: 120.0,
            duration_sec: 5400.0,
        };

        let started = Instant::now();
        rpc.update_activity(true, "1234567890", &payload);
        assert!(
            started.elapsed() < Duration::from_millis(20),
            "update_activity blocked for {:?}",
            started.elapsed()
        );

        server_handle.join().expect("mock server completed");
    }
}
