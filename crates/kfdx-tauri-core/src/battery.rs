use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BatteryStatus {
    /// Normalized battery level in `0.0..=1.0`.
    pub level: f64,
    /// `true` when plugged into AC / charging / full.
    pub charging: bool,
}

#[cfg(target_os = "linux")]
pub fn parse_linux_battery_fields(capacity_str: &str, status_str: &str) -> Option<BatteryStatus> {
    let cap: f64 = capacity_str.trim().parse().ok()?;
    let level = (cap / 100.0).clamp(0.0, 1.0);
    let status_lower = status_str.trim().to_ascii_lowercase();
    let charging = status_lower != "discharging";
    Some(BatteryStatus { level, charging })
}

/// Returns native OS battery level & charging state for Eco-Mode (`auto_battery`).
pub fn read_battery_status() -> Option<BatteryStatus> {
    #[cfg(target_os = "linux")]
    {
        let entries = std::fs::read_dir("/sys/class/power_supply").ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let is_bat = name.starts_with("BAT")
                || std::fs::read_to_string(path.join("type"))
                    .map(|t| t.trim().eq_ignore_ascii_case("Battery"))
                    .unwrap_or(false);
            if !is_bat {
                continue;
            }
            let Ok(cap) = std::fs::read_to_string(path.join("capacity")) else {
                continue;
            };
            let status = std::fs::read_to_string(path.join("status")).unwrap_or_default();
            if let Some(parsed) = parse_linux_battery_fields(&cap, &status) {
                return Some(parsed);
            }
        }
        None
    }

    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("pmset")
            .args(["-g", "batt"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let pct_idx = text.find('%')?;
        let before = &text[..pct_idx];
        let digits: String = before
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        let cap: f64 = digits.parse().ok()?;
        let lower = text.to_ascii_lowercase();
        let charging =
            lower.contains("ac power") || lower.contains("charging;") || lower.contains("charged;");
        Some(BatteryStatus {
            level: (cap / 100.0).clamp(0.0, 1.0),
            charging,
        })
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        None
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn test_parse_linux_battery_fields() {
        let discharging = parse_linux_battery_fields("25\n", "Discharging\n").unwrap();
        assert!((discharging.level - 0.25).abs() < 1e-6);
        assert!(!discharging.charging);

        let full = parse_linux_battery_fields("100", "Full").unwrap();
        assert!((full.level - 1.0).abs() < 1e-6);
        assert!(full.charging);

        assert!(parse_linux_battery_fields("invalid", "Charging").is_none());
    }
}
