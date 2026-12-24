use rodio::{buffer::SamplesBuffer, Decoder, OutputStream, OutputStreamHandle, Sink, Source};
use std::io::Cursor;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

#[derive(Clone, Copy)]
pub struct SoundAssets {
    pub log_prefix: &'static str,
    pub startup: &'static [u8],
    pub hovercard: &'static [u8],
    pub opencard: &'static [u8],
    pub buttonclick: &'static [u8],
}

#[derive(Clone, Copy, Debug)]
enum UiSoundType {
    Hover,
    ModalOpen,
    ButtonClick,
}

struct PredecodedSound {
    samples: Arc<[f32]>,
    channels: u16,
    sample_rate: u32,
}

fn decode_sound(bytes: &'static [u8]) -> Option<PredecodedSound> {
    let source = Decoder::new(Cursor::new(bytes)).ok()?;
    let channels = source.channels();
    let sample_rate = source.sample_rate();
    let samples: Vec<f32> = source.convert_samples::<f32>().collect();
    Some(PredecodedSound {
        samples: Arc::from(samples),
        channels,
        sample_rate,
    })
}

static UI_AUDIO_TX: OnceLock<Sender<UiSoundType>> = OnceLock::new();

fn get_or_init_ui_audio_tx(assets: SoundAssets) -> &'static Sender<UiSoundType> {
    UI_AUDIO_TX.get_or_init(|| {
        let (tx, rx) = channel::<UiSoundType>();
        std::thread::spawn(move || {
            let hover_sound = decode_sound(assets.hovercard);
            let modal_sound = decode_sound(assets.opencard);
            let click_sound = decode_sound(assets.buttonclick);

            let mut active_stream: Option<(OutputStream, OutputStreamHandle)> = None;
            let mut last_hover_time = Instant::now() - Duration::from_secs(1);

            loop {
                match rx.recv_timeout(Duration::from_secs(10)) {
                    Ok(sound_type) => {
                        if let UiSoundType::Hover = sound_type {
                            if last_hover_time.elapsed() < Duration::from_millis(35) {
                                continue;
                            }
                            last_hover_time = Instant::now();
                        }

                        if active_stream.is_none() {
                            match OutputStream::try_default() {
                                Ok(pair) => active_stream = Some(pair),
                                Err(_) => {
                                    eprintln!(
                                        "{}: failed to acquire default audio stream for UI feedback sounds",
                                        assets.log_prefix
                                    );
                                    continue;
                                }
                            }
                        }

                        let Some((_, stream_handle)) = active_stream.as_ref() else {
                            continue;
                        };

                        let Ok(sink) = Sink::try_new(stream_handle) else {
                            continue;
                        };

                        let (volume, predecoded) = match sound_type {
                            UiSoundType::Hover => (0.50, hover_sound.as_ref()),
                            UiSoundType::ModalOpen => (0.60, modal_sound.as_ref()),
                            UiSoundType::ButtonClick => (0.55, click_sound.as_ref()),
                        };

                        if let Some(sound) = predecoded {
                            sink.set_volume(volume);
                            sink.append(SamplesBuffer::new(
                                sound.channels,
                                sound.sample_rate,
                                sound.samples.to_vec(),
                            ));
                            sink.detach();
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        active_stream = None;
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        });
        tx
    })
}

pub fn play_ui_sound(assets: SoundAssets, sound_type: &str) {
    let sound = match sound_type {
        "hover" => UiSoundType::Hover,
        "modal_open" => UiSoundType::ModalOpen,
        "button_click" => UiSoundType::ButtonClick,
        _ => return,
    };
    let tx = get_or_init_ui_audio_tx(assets);
    let _ = tx.send(sound);
}

pub fn play_startup_sound(assets: SoundAssets, volume: Option<f32>) {
    let vol = volume.unwrap_or(0.55).clamp(0.0, 1.0);
    std::thread::spawn(move || {
        let Ok((_stream, stream_handle)) = OutputStream::try_default() else {
            eprintln!(
                "{}: failed to acquire default audio output stream (ALSA/Pulse/PipeWire)",
                assets.log_prefix
            );
            return;
        };
        let Ok(sink) = Sink::try_new(&stream_handle) else {
            eprintln!("{}: failed to create audio sink", assets.log_prefix);
            return;
        };
        sink.set_volume(vol);

        let cursor = Cursor::new(assets.startup);
        match Decoder::new(cursor) {
            Ok(source) => {
                sink.append(source);
                sink.sleep_until_end();
            }
            Err(e) => {
                eprintln!(
                    "{}: failed to decode embedded startup mp3: {e}",
                    assets.log_prefix
                );
            }
        }
    });
}

pub fn assert_all_sounds_decode(assets: SoundAssets) {
    for (name, bytes) in [
        ("startup", assets.startup),
        ("hovercard", assets.hovercard),
        ("opencard", assets.opencard),
        ("buttonclick", assets.buttonclick),
    ] {
        let decoded =
            decode_sound(bytes).unwrap_or_else(|| panic!("Failed to decode embedded {} MP3", name));
        assert!(decoded.channels >= 1, "{} channels should be >= 1", name);
        assert!(decoded.sample_rate >= 8000, "{} sample_rate invalid", name);
        assert!(
            !decoded.samples.is_empty(),
            "{} decoded samples empty",
            name
        );
    }
}
