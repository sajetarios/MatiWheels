import CoreLocation
import UIKit
import WebKit

final class Shift: NSObject, CLLocationManagerDelegate, URLSessionTaskDelegate {
    private let gps = CLLocationManager()
    private var key = ""
    private var cookie = ""
    private var deadline: Timer?
    private var upload: URLSessionDataTask?
    private var sent = Date.distantPast
    private var generation = 0
    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: .main)

    func stop() {
        generation += 1
        deadline?.invalidate()
        gps.stopUpdatingLocation()
        upload?.cancel()
        upload = nil
        key = ""
        cookie = ""
        sent = .distantPast
    }

    func start(_ selector: String, in web: WKWebView) {
        guard UIApplication.shared.applicationState == .active else { return }
        if key != selector { stop() }
        deadline?.invalidate()
        deadline = Timer.scheduledTimer(withTimeInterval: 3600, repeats: false) { [weak self] _ in self?.stop() }
        if key == selector { return }
        let epoch = generation
        let name = "__Host-mw-" + String(selector.dropFirst(4))
        web.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self, epoch == self.generation, UIApplication.shared.applicationState == .active,
                  let c = cookies.first(where: { $0.domain == App.host && $0.isSecure && $0.isHTTPOnly && $0.name == name }) else { return }
            self.key = selector
            self.cookie = name + "=" + c.value
            self.gps.delegate = self
            self.gps.activityType = .automotiveNavigation
            self.gps.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
            self.gps.distanceFilter = 15
            self.gps.pausesLocationUpdatesAutomatically = true
            self.gps.showsBackgroundLocationIndicator = true
            self.gps.allowsBackgroundLocationUpdates = true
            self.gps.requestWhenInUseAuthorization()
            self.locationManagerDidChangeAuthorization(self.gps)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard !key.isEmpty else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: manager.startUpdatingLocation()
        case .denied, .restricted: stop()
        default: break
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { stop() }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard !key.isEmpty, upload == nil, UIApplication.shared.applicationState == .background,
              let loc = locations.last, loc.horizontalAccuracy >= 0, loc.horizontalAccuracy <= 100,
              abs(loc.timestamp.timeIntervalSinceNow) < 25, Date().timeIntervalSince(sent) >= 15 else { return }
        let fix: [String: Any] = ["pos":[loc.coordinate.latitude,loc.coordinate.longitude],
                                  "accuracy":loc.horizontalAccuracy,"speed":loc.speed,
                                  "time":loc.timestamp.timeIntervalSince1970 * 1000]
        var request = URLRequest(url: App.root.appendingPathComponent("api/pilot"), timeoutInterval: 10)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue(cookie, forHTTPHeaderField:"Cookie")
        request.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
        request.setValue("application/json", forHTTPHeaderField:"Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject:["op":"shiftFix","role":"driver","matchingFix":fix])
        sent = Date()
        let epoch = generation
        upload = session.dataTask(with: request) { [weak self] data, response, _ in
            guard let self, epoch == self.generation else { return }
            self.upload = nil
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let result = data.flatMap { try? JSONSerialization.jsonObject(with:$0) as? [String:Any] }
            if [401,403,404].contains(code) || result?["stop"] as? Bool == true { self.stop() }
        }
        upload?.resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
