use udx_lib::storage::Storage;

#[tokio::test]
async fn test_storage_lifecycle_in_test() {
    let storage = Storage::in_memory().expect("in memory");
    let settings = storage.get_settings().expect("settings");
    assert_eq!(settings.active_mirror, "https://eneyida.tv");
    assert_eq!(settings.custom_mirrors.len(), 2);
}
