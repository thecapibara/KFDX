use kfdx_tauri_core::mpris::MprisState as CoreMprisState;
use tauri::AppHandle;

pub struct MprisState(CoreMprisState);

impl MprisState {
    pub fn new() -> Self {
        Self(CoreMprisState::new("udx", "UDX"))
    }

    pub fn init(&self, app: &AppHandle) {
        self.0.init(app);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update(
        &self,
        app: &AppHandle,
        title: String,
        artist: Option<String>,
        album: Option<String>,
        poster: Option<String>,
        duration_sec: Option<f64>,
        position_sec: Option<f64>,
        is_playing: bool,
    ) {
        self.0.update(
            app,
            title,
            artist,
            album,
            poster,
            duration_sec,
            position_sec,
            is_playing,
        );
    }

    pub fn clear(&self) {
        self.0.clear();
    }
}

impl Default for MprisState {
    fn default() -> Self {
        Self::new()
    }
}
