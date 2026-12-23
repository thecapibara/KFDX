pub use kfdx_tauri_core::remote::{RemoteCommandEvent, RemotePlaybackState, RemoteServerInfo};
use kfdx_tauri_core::remote::{RemoteConfig, RemoteControlState as CoreRemoteControlState};
use tauri::AppHandle;

const CONFIG: RemoteConfig = RemoteConfig {
    default_port: 17420,
    app_name: "RDX",
};

pub struct RemoteControlState(CoreRemoteControlState);

impl RemoteControlState {
    pub fn new() -> Self {
        Self(CoreRemoteControlState::new(CONFIG))
    }

    pub fn update_playback(&self, state: RemotePlaybackState) {
        self.0.update_playback(state);
    }

    pub fn clear_playback(&self) {
        self.0.clear_playback();
    }

    pub fn info(&self) -> RemoteServerInfo {
        self.0.info()
    }

    pub fn start(&self, app_handle: AppHandle) -> Result<RemoteServerInfo, String> {
        self.0.start(app_handle)
    }

    pub fn stop(&self) -> RemoteServerInfo {
        self.0.stop()
    }
}

impl Default for RemoteControlState {
    fn default() -> Self {
        Self::new()
    }
}
