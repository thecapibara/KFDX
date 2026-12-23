use std::net::{IpAddr, Ipv4Addr};
use url::{Host, Url};

pub fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_unspecified()
        || o[0] == 0
        || (o[0] == 100 && (o[1] & 0xc0) == 64)
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 192 && o[1] == 0 && o[2] == 2)
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        || (o[0] == 198 && o[1] == 51 && o[2] == 100)
        || (o[0] == 203 && o[1] == 0 && o[2] == 113)
        || o[0] >= 240
}

pub fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_blocked_ipv4(mapped);
            }
            if let Some(compat) = v6.to_ipv4() {
                return is_blocked_ipv4(compat);
            }
            let segs = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (segs[0] & 0xfe00) == 0xfc00
                || (segs[0] & 0xffc0) == 0xfe80
        }
    }
}

pub fn is_safe_remote_url(u: &Url) -> bool {
    let scheme = u.scheme();
    if scheme != "http" && scheme != "https" {
        return false;
    }
    if !u.username().is_empty() || u.password().is_some() {
        return false;
    }
    match u.host() {
        Some(Host::Ipv4(v4)) => !is_blocked_ipv4(v4),
        Some(Host::Ipv6(v6)) => !is_blocked_ip(IpAddr::V6(v6)),
        Some(Host::Domain(dom)) => {
            let lower = dom.trim_end_matches('.').to_ascii_lowercase();
            if lower.is_empty()
                || lower == "localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
                || lower.ends_with(".internal")
                || lower.ends_with(".localdomain")
            {
                return false;
            }
            if let Ok(ip) = lower.parse::<IpAddr>() {
                return !is_blocked_ip(ip);
            }
            true
        }
        None => false,
    }
}

pub fn safe_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 10 {
            attempt.error("too many redirects")
        } else if !is_safe_remote_url(attempt.url()) {
            attempt.error("unsafe redirect target blocked")
        } else {
            attempt.follow()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_safe_remote_url_blocks_ssrf_targets() {
        let blocked = [
            "file:///etc/passwd",
            "ftp://example.com/video.mp4",
            "http://user:pass@cdn.example.com/v.mp4",
            "http://localhost/secret",
            "http://foo.localhost/secret",
            "http://printer.local/status",
            "http://meta.internal/",
            "http://127.0.0.1:8080/a",
            "http://127.0.0.2/",
            "http://2130706433/",
            "http://0.0.0.0/",
            "http://10.0.0.1/",
            "http://172.16.5.4/",
            "http://192.168.1.1/",
            "http://169.254.169.254/latest/meta-data/",
            "http://100.64.0.1/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:169.254.169.254]/",
            "http://[fc00::1]/",
            "http://[fe80::1]/",
        ];
        for raw in blocked {
            let u = Url::parse(raw).unwrap_or_else(|e| panic!("failed to parse {raw}: {e}"));
            assert!(!is_safe_remote_url(&u), "expected blocked: {raw}");
        }

        let allowed = [
            "https://cdn.example.com/hls/index.m3u8",
            "https://s30.hdvbua.pro/media2/1080/index.m3u8",
            "http://93.184.216.34/video.mp4",
        ];
        for raw in allowed {
            let u = Url::parse(raw).unwrap();
            assert!(is_safe_remote_url(&u), "expected allowed: {raw}");
        }
    }
}
