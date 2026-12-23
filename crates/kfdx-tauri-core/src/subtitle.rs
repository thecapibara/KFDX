use url::Url;

pub const MAX_SUBTITLE_BYTES: usize = 5 * 1024 * 1024;

pub fn validate_subtitle_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty subtitle url".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "invalid subtitle url".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        _ => Err("unsupported subtitle url scheme".to_string()),
    }
}

/// Returns a string that always starts with the `WEBVTT` header.
pub fn ensure_webvtt(raw: &str) -> String {
    let cleaned = raw.trim_start_matches('\u{feff}').trim_start();
    let already_vtt = cleaned
        .get(..6)
        .map(|head| head.eq_ignore_ascii_case("WEBVTT"))
        .unwrap_or(false);

    if already_vtt {
        return cleaned.to_string();
    }

    let body = srt_body_to_vtt(cleaned);
    if body.is_empty() {
        "WEBVTT\n\n".to_string()
    } else {
        format!("WEBVTT\n\n{}\n", body)
    }
}

fn srt_body_to_vtt(input: &str) -> String {
    let normalised = input.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalised.split('\n').collect();

    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut idx = 0usize;
    while idx < lines.len() {
        let line = lines[idx];
        let trimmed = line.trim();

        let next_is_timing = lines
            .get(idx + 1)
            .map(|next| next.contains("-->"))
            .unwrap_or(false);
        let is_cue_index = !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit());
        if is_cue_index && next_is_timing {
            idx += 1;
            continue;
        }

        if line.contains("-->") {
            out.push(normalize_timing_line(line));
        } else {
            out.push(line.to_string());
        }
        idx += 1;
    }

    out.join("\n").trim().to_string()
}

fn normalize_timing_line(line: &str) -> String {
    line.split_whitespace()
        .map(|token| {
            if token.contains(':') && token.contains(',') {
                token.replace(',', ".")
            } else {
                token.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srt_is_upgraded_to_webvtt() {
        let srt = "1\r\n00:00:01,250 --> 00:00:03,500\r\nПривіт\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n<i>Світ</i>\r\n";
        let vtt = ensure_webvtt(srt);
        assert!(vtt.starts_with("WEBVTT\n\n"));
        assert!(vtt.contains("00:00:01.250 --> 00:00:03.500"));
        assert!(vtt.contains("<i>Світ</i>"));
    }

    #[test]
    fn valid_webvtt_is_idempotent() {
        let vtt = "\u{feff}WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOk\n";
        assert_eq!(
            ensure_webvtt(vtt),
            "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOk\n"
        );
    }

    #[test]
    fn subtitle_url_validation() {
        assert!(validate_subtitle_url("https://cdn.example.com/sub.vtt").is_ok());
        assert!(validate_subtitle_url("file:///etc/passwd").is_err());
        assert!(validate_subtitle_url("   ").is_err());
    }
}
