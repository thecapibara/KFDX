use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use base64::Engine;
use serde::Deserialize;
use sha2::Sha512;

type Aes256CbcDec = cbc::Decryptor<aes::Aes256>;

const TAG_PASSPHRASE: &[u8] = b"297796CCB81D255125";

#[derive(Debug, Deserialize)]
struct EncryptedTag {
    ciphertext: String,
    iv: String,
    salt: String,
}

/// Decrypts `<player-control data-tag1='...'>` JSON using PBKDF2-HMAC-SHA512 (999 iters) + AES-256-CBC.
pub fn decrypt_player_tag(raw_json: &str) -> Option<String> {
    let tag: EncryptedTag = serde_json::from_str(raw_json.trim()).ok()?;
    let salt = hex::decode(tag.salt.trim()).ok()?;
    let iv = hex::decode(tag.iv.trim()).ok()?;
    let mut ct = base64::engine::general_purpose::STANDARD
        .decode(tag.ciphertext.trim())
        .ok()?;

    let mut key = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha512>(TAG_PASSPHRASE, &salt, 999, &mut key);

    let dec = Aes256CbcDec::new_from_slices(&key, &iv).ok()?;
    let plain_bytes = dec.decrypt_padded_mut::<Pkcs7>(&mut ct).ok()?;
    let plain = String::from_utf8(plain_bytes.to_vec()).ok()?;
    Some(plain.replace('\\', ""))
}

/// Decodes TortugaCore obfuscated strings: `btoa(seed_byte + xor_stream) + "=="`.
pub fn decode_tortuga_string(encoded: &str) -> Option<String> {
    let trimmed = encoded.trim();
    if trimmed.is_empty() {
        return None;
    }
    let stripped = trimmed.strip_suffix("==").unwrap_or(trimmed);
    let raw = base64::engine::general_purpose::STANDARD
        .decode(stripped)
        .or_else(|_| {
            base64::engine::general_purpose::STANDARD_NO_PAD.decode(stripped.trim_end_matches('='))
        })
        .ok()?;

    if raw.len() < 2 {
        return None;
    }
    let seed = raw[0];
    let mut out = Vec::with_capacity(raw.len() - 1);
    for (idx, &byte) in raw[1..].iter().enumerate() {
        let k = seed
            .wrapping_add(7u8.wrapping_mul((idx % 256) as u8))
            .wrapping_add(13);
        out.push(byte ^ k);
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_tortuga_string_roundtrip() {
        let seed: u8 = 0x2a;
        let url = "https://cdn.example/video.m3u8";
        let mut payload = vec![seed];
        for (idx, b) in url.as_bytes().iter().enumerate() {
            let k = seed
                .wrapping_add(7u8.wrapping_mul((idx % 256) as u8))
                .wrapping_add(13);
            payload.push(b ^ k);
        }
        let encoded = format!(
            "{}==",
            base64::engine::general_purpose::STANDARD.encode(payload)
        );
        assert_eq!(decode_tortuga_string(&encoded).as_deref(), Some(url));
    }

    #[test]
    fn decrypts_player_tag_roundtrip_and_unescapes_slashes() {
        use aes::cipher::BlockEncryptMut;
        type Aes256CbcEnc = cbc::Encryptor<aes::Aes256>;

        let salt = [0x11u8; 16];
        let iv = [0x22u8; 16];
        let mut key = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<Sha512>(TAG_PASSPHRASE, &salt, 999, &mut key);

        let plaintext = br#"https:\/\/cdn.test\/playlist.m3u8"#;
        let mut buf = vec![0u8; plaintext.len() + 16];
        buf[..plaintext.len()].copy_from_slice(plaintext);
        let ct = Aes256CbcEnc::new_from_slices(&key, &iv)
            .expect("encryptor")
            .encrypt_padded_mut::<Pkcs7>(&mut buf, plaintext.len())
            .expect("encrypt");

        let raw_json = serde_json::json!({
            "ciphertext": base64::engine::general_purpose::STANDARD.encode(ct),
            "iv": hex::encode(iv),
            "salt": hex::encode(salt),
        })
        .to_string();

        assert_eq!(
            decrypt_player_tag(&raw_json).as_deref(),
            Some("https://cdn.test/playlist.m3u8")
        );
    }

    #[test]
    fn decrypt_player_tag_rejects_invalid_inputs() {
        assert!(decrypt_player_tag("not json").is_none());
        assert!(decrypt_player_tag(r#"{"ciphertext":"AA==","iv":"zz","salt":"00"}"#).is_none());
        assert!(decrypt_player_tag(r#"{"ciphertext":"AA==","iv":"0011","salt":"0011"}"#).is_none());
        assert!(decrypt_player_tag(
            r#"{"ciphertext":"AAAAAAAAAAAAAAAAAAAAAA==","iv":"00000000000000000000000000000000","salt":"11111111111111111111111111111111"}"#
        )
        .is_none());
    }
}
