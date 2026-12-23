use kfdx_tauri_core::audio::SoundAssets;

const ASSETS: SoundAssets = SoundAssets {
    log_prefix: "RDX Audio",
    startup: include_bytes!("../../public/startup.mp3"),
    hovercard: include_bytes!("../../public/hovercard.mp3"),
    opencard: include_bytes!("../../public/opencard.mp3"),
    buttonclick: include_bytes!("../../public/buttonclick.mp3"),
};

pub fn play_ui_sound(sound_type: &str) {
    kfdx_tauri_core::audio::play_ui_sound(ASSETS, sound_type);
}

pub fn play_startup_sound(volume: Option<f32>) {
    kfdx_tauri_core::audio::play_startup_sound(ASSETS, volume);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_all_embedded_sounds_decode() {
        kfdx_tauri_core::audio::assert_all_sounds_decode(ASSETS);
    }
}
