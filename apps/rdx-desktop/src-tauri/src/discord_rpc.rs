pub use kfdx_discord_rpc::{DiscordActivityPayload, DiscordRpcConfig, DiscordRpcStatus};

pub const DEFAULT_DISCORD_CLIENT_ID: &str = "1576167329119735900";
pub const RDX_LOGO_URL: &str =
    "https://raw.githubusercontent.com/thecapibara/RDX/main/public/logo.png";

const CONFIG: DiscordRpcConfig = DiscordRpcConfig {
    default_client_id: DEFAULT_DISCORD_CLIENT_ID,
    logo_url: RDX_LOGO_URL,
    app_name: "RDX",
    small_text: "RDX Cinema",
    nonce_prefix: "rdx",
};

pub struct DiscordRpcState(kfdx_discord_rpc::DiscordRpcState);

impl DiscordRpcState {
    pub fn new() -> Self {
        Self(kfdx_discord_rpc::DiscordRpcState::new(CONFIG))
    }

    pub fn status(&self, enabled: bool, client_id: &str) -> DiscordRpcStatus {
        self.0.status(enabled, client_id)
    }

    pub fn update_activity(
        &self,
        enabled: bool,
        client_id: &str,
        payload: &DiscordActivityPayload,
    ) {
        self.0.update_activity(enabled, client_id, payload)
    }

    pub fn clear_activity(&self) {
        self.0.clear_activity()
    }

    pub fn disconnect(&self) {
        self.0.disconnect()
    }
}

impl Default for DiscordRpcState {
    fn default() -> Self {
        Self::new()
    }
}
