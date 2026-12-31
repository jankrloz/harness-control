use tauri::AppHandle;

#[cfg(target_os = "macos")]
mod macos {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread, DefinedClass};
    use objc2_foundation::{NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
        UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use std::sync::OnceLock;
    use tauri::AppHandle;

    struct DelegateIvars {
        app_handle: AppHandle,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "HarnessControlNotificationDelegate"]
        #[ivars = DelegateIvars]
        struct NotificationDelegate;

        unsafe impl NSObjectProtocol for NotificationDelegate {}

        unsafe impl UNUserNotificationCenterDelegate for NotificationDelegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present_notification(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                completion_handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                let options = UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound;
                completion_handler.call((options,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive_notification_response(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                completion_handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let content = response.notification().request().content();
                let target_hash = content
                    .targetContentIdentifier()
                    .map(|s| s.to_string())
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        let t = content.threadIdentifier().to_string();
                        if t.is_empty() {
                            None
                        } else {
                            Some(t)
                        }
                    })
                    .unwrap_or_else(|| "#/outdated".to_string());

                let app = self.ivars().app_handle.clone();
                let _ = self.ivars().app_handle.run_on_main_thread(move || {
                    crate::tray::show_main_window(&app, Some(&target_hash));
                });

                completion_handler.call(());
            }

            #[unsafe(method(userNotificationCenter:openSettingsForNotification:))]
            fn open_settings_for_notification(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: Option<&UNNotification>,
            ) {
                let app = self.ivars().app_handle.clone();
                let _ = self.ivars().app_handle.run_on_main_thread(move || {
                    crate::tray::show_main_window(&app, Some("#/settings"));
                });
            }
        }
    );

    impl NotificationDelegate {
        fn new(app_handle: AppHandle) -> Retained<Self> {
            let this = Self::alloc().set_ivars(DelegateIvars { app_handle });
            unsafe { msg_send![super(this), init] }
        }
    }

    struct DelegateHolder(Retained<NotificationDelegate>);
    unsafe impl Send for DelegateHolder {}
    unsafe impl Sync for DelegateHolder {}

    static DELEGATE: OnceLock<DelegateHolder> = OnceLock::new();

    fn is_bundled() -> bool {
        NSBundle::mainBundle().bundleIdentifier().is_some()
    }

    pub fn init_notifications(app: AppHandle) {
        if !is_bundled() {
            return;
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let holder = DELEGATE.get_or_init(|| DelegateHolder(NotificationDelegate::new(app)));
        let proto = ProtocolObject::from_ref(&*holder.0);
        center.setDelegate(Some(proto));

        let options = UNAuthorizationOptions::Alert
            | UNAuthorizationOptions::Sound
            | UNAuthorizationOptions::Badge;
        let handler = RcBlock::new(|_granted: Bool, _err: *mut NSError| {});
        center.requestAuthorizationWithOptions_completionHandler(options, &handler);
    }

    pub fn send_context_notification(
        title: &str,
        subtitle: &str,
        body: &str,
        target_hash: &str,
        identifier: &str,
    ) {
        if !is_bundled() {
            return;
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setSubtitle(&NSString::from_str(subtitle));
        content.setBody(&NSString::from_str(body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let ns_hash = NSString::from_str(target_hash);
        content.setThreadIdentifier(&ns_hash);
        content.setTargetContentIdentifier(Some(&ns_hash));

        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(identifier),
            &content,
            None,
        );
        let handler = RcBlock::new(|_err: *mut NSError| {});
        center.addNotificationRequest_withCompletionHandler(&request, Some(&handler));
    }
}

pub fn init_notifications(app: AppHandle) {
    #[cfg(target_os = "macos")]
    macos::init_notifications(app);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

pub fn send_context_notification(
    title: &str,
    subtitle: &str,
    body: &str,
    target_hash: &str,
    identifier: &str,
) {
    #[cfg(target_os = "macos")]
    macos::send_context_notification(title, subtitle, body, target_hash, identifier);
    #[cfg(not(target_os = "macos"))]
    let _ = (title, subtitle, body, target_hash, identifier);
}
