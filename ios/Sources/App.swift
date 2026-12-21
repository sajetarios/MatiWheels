import UIKit
import WebKit
import UserNotifications
import FirebaseCore
import FirebaseMessaging
import CryptoKit

@main
final class App: UIResponder, UIApplicationDelegate, WKNavigationDelegate, WKUIDelegate,
                 WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate {
    static let host = "matiwheels-pilot.pages.dev"
    static let root = URL(string: "https://" + host + "/")!
    var window: UIWindow?
    private var web: WKWebView!
    private let shift = Shift()
    private var openInbox = false
    private var registration: ((Any?, String?) -> Void)?
    private var firebaseReady = false

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey:Any]?) -> Bool {
        if Bundle.main.path(forResource:"GoogleService-Info",ofType:"plist") != nil {
            FirebaseApp.configure()
            firebaseReady = true
        }
        UNUserNotificationCenter.current().delegate = self
        let config = WKWebViewConfiguration()
        let content = config.userContentController
        content.addScriptMessageHandler(self, contentWorld: .page, name: "mati")
        if let url = Bundle.main.url(forResource:"Bridge",withExtension:"js"),
           let js = try? String(contentsOf:url, encoding:.utf8) {
            content.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        }
        web = WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate = self
        web.uiDelegate = self
        let controller = UIViewController()
        controller.view = web
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = controller
        self.window = window
        window.makeKeyAndVisible()
        web.load(URLRequest(url:Self.root))
        return true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "tel", action.navigationType == .linkActivated {
            UIApplication.shared.open(url)
        }
        let local = url.scheme == "https" && url.host == Self.host && (url.port ?? 443) == 443
        let allowed = local && ["/","/driver/","/driver","/passenger/","/passenger","/join","/join/"].contains(url.path)
        if allowed && action.targetFrame?.isMainFrame == true && !url.path.hasPrefix("/driver") { shift.stop() }
        decisionHandler(allowed ? .allow : .cancel)
    }

    // WKWebView does not show the existing portal confirmation dialogs by default.
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let dialog = UIAlertController(title:"MatiWheels",message:message,preferredStyle:.alert)
        dialog.addAction(UIAlertAction(title:"Cancel",style:.cancel){_ in completionHandler(false)})
        dialog.addAction(UIAlertAction(title:"Continue",style:.default){_ in completionHandler(true)})
        window?.rootViewController?.present(dialog,animated:true)
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let dialog = UIAlertController(title:"MatiWheels",message:message,preferredStyle:.alert)
        dialog.addAction(UIAlertAction(title:"OK",style:.default){_ in completionHandler()})
        window?.rootViewController?.present(dialog,animated:true)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "https", origin.host == Self.host,
              [0,443].contains(origin.port), let q = message.body as? [String:String],
              let key = q["key"], key.range(of:"^mw[pt]\\.[a-f0-9]{32}$",options:.regularExpression) != nil,
              let role = q["role"], ["driver","passenger"].contains(role),
              let path = web.url?.path, (role == "driver" ? ["/driver","/driver/"] : ["/","/passenger","/passenger/"]).contains(path)
        else { reply(nil,"Sign in again."); return }
        let session = Data(SHA256.hash(data:Data(key.utf8))).base64EncodedString()
        let prefs = UserDefaults.standard
        switch q["op"] {
        case "shiftOn" where role == "driver":
            guard prefs.string(forKey:"binding") == session else { reply(nil,"Enable notifications."); return }
            shift.start(key,in:web)
        case "shiftOff": shift.stop()
        case "pushOff":
            shift.stop()
            prefs.removeObject(forKey:"binding")
        case "pushOn":
            guard firebaseReady, registration == nil else { reply(nil,"Check iOS push configuration."); return }
            registration = reply
            UNUserNotificationCenter.current().requestAuthorization(options:[.alert,.badge,.sound]) { ok,_ in
                DispatchQueue.main.async {
                    if ok { UIApplication.shared.registerForRemoteNotifications() }
                    else { self.complete(nil,"Allow notifications in Settings.") }
                }
            }
            return
        case "registered": prefs.set(session,forKey:"binding")
        case "pushStatus":
            let open = openInbox
            openInbox = false
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                DispatchQueue.main.async {
                    let enabled = self.firebaseReady && settings.authorizationStatus == .authorized && prefs.string(forKey:"binding") == session
                    if enabled { UIApplication.shared.registerForRemoteNotifications() }
                    reply(["enabled":enabled,"open":open,"renew":enabled && prefs.bool(forKey:"renew")],nil)
                }
            }
            return
        default: reply(nil,"Unavailable operation."); return
        }
        reply([String:Bool](),nil)
    }

    private func complete(_ value: Any?, _ error: String?) {
        let callback = registration
        registration = nil
        callback?(value,error)
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        guard firebaseReady else { return }
        Messaging.messaging().apnsToken = deviceToken
        Messaging.messaging().token { token,_ in
            DispatchQueue.main.async {
                guard let token else { self.complete(nil,"Firebase registration failed."); return }
                let digest = Data(SHA256.hash(data:Data(token.utf8))).base64EncodedString()
                let prefs = UserDefaults.standard
                if self.registration != nil {
                    prefs.set(digest,forKey:"tokenDigest")
                    prefs.set(false,forKey:"renew")
                    self.complete(["token":token],nil)
                } else if prefs.string(forKey:"tokenDigest") != digest {
                    prefs.set(true,forKey:"renew")
                }
            }
        }
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        complete(nil,"Check APNs entitlement and connectivity.")
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        openInbox = true
        web?.evaluateJavaScript("window.mwAlerts?.refreshNative?.()")
        completionHandler()
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner,.sound])
    }
}
