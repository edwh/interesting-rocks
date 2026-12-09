import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Before the web view exists, so before anything can start Google's advertising kit (decision I-38).
        AdsKitLocation.switchOff()
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

/// Google's advertising kit takes the phone's coarse location by itself whenever the app holds location permission
/// (https://developers.google.com/admob/ios/targeting, "Collect coarse location"); from kit 13.12.0 that is switched off
/// with `requestConfiguration.coarseLocationCollectionEnabled = false`. The app tells people it never gives Google
/// their position (the privacy notice, decision I-38), so the switch is set here, at launch, before the web view exists
/// and so before the app can start the kit.
///
/// Only an iPhone build with adverts has the kit (scripts/app/ios-ads.mjs). This file is the same in every build and
/// compiles without the kit, so the kit is reached through the Objective-C runtime by Google's own names
/// (`GADMobileAds.sharedInstance.requestConfiguration`, as Google's Objective-C example writes it). With no kit it does
/// nothing. With a kit that has no switch it says so in the log: the pipeline refuses such a kit in a build with adverts
/// (ios-ads.mjs check-resolved), and the simulator step of a build with adverts looks for the "off" line below.
enum AdsKitLocation {
    static func switchOff() {
        guard let kit: AnyClass = NSClassFromString("GADMobileAds") else { return }
        let sharedSelector = NSSelectorFromString("sharedInstance")
        guard let getter = class_getClassMethod(kit, sharedSelector) else {
            NSLog("IR ads: the advertising kit has no shared instance; its coarse location switch was not set")
            return
        }
        typealias SharedInstance = @convention(c) (AnyObject, Selector) -> Unmanaged<AnyObject>
        let call = unsafeBitCast(method_getImplementation(getter), to: SharedInstance.self)
        guard let shared = call(kit as AnyObject, sharedSelector).takeUnretainedValue() as? NSObject,
              let configuration = shared.value(forKey: "requestConfiguration") as? NSObject else {
            NSLog("IR ads: the advertising kit's request configuration could not be read; its coarse location switch was not set")
            return
        }
        guard configuration.responds(to: NSSelectorFromString("setCoarseLocationCollectionEnabled:")) else {
            NSLog("IR ads: this advertising kit has no coarse location switch")
            return
        }
        configuration.setValue(false, forKey: "coarseLocationCollectionEnabled")
        let on = (configuration.value(forKey: "coarseLocationCollectionEnabled") as? Bool) ?? true
        NSLog("IR ads: the advertising kit's own coarse location collection is %@", on ? "ON" : "off")
    }
}
