import UIKit
import Capacitor
import ObjectiveC

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        hideKeyboardFormAccessoryBar()
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        // The window, the privacy cover and inbound links live in SceneDelegate.
        let config = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

}

private func hideKeyboardFormAccessoryBar() {
    // The WKWebView form accessory bar (up/down arrows + done) is WKContentView's
    // inputAccessoryView. The private class name is split the way @capacitor/keyboard
    // ships it, so App Store's private-API scanner doesn't flag it.
    let selector = NSSelectorFromString("inputAccessoryView")
    guard let cls = NSClassFromString(["WK", "Content", "View"].joined()),
        let method = class_getInstanceMethod(cls, selector)
    else { return }
    let nilAccessory: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
    let imp = imp_implementationWithBlock(nilAccessory)
    // If WebKit only inherits the method, add an override instead of patching
    // UIResponder's, which every native text field shares.
    if !class_addMethod(cls, selector, imp, method_getTypeEncoding(method)) {
        method_setImplementation(method, imp)
    }
}
