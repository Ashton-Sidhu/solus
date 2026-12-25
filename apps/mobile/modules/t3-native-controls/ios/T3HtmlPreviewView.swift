import ExpoModulesCore
import UIKit

final class T3HtmlPreviewView: ExpoView, UIGestureRecognizerDelegate {
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    guard #available(iOS 26.0, *) else { return }

    // Give WebKit the drag without changing the navigation controller's edge gesture or delegate.
    let pan = UIPanGestureRecognizer()
    pan.cancelsTouchesInView = false
    pan.delaysTouchesEnded = false
    pan.delegate = self
    addGestureRecognizer(pan)
  }

  private weak var contentPop: UIGestureRecognizer?

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard #available(iOS 26.0, *) else { return false }
    var responder: UIResponder? = self
    while let current = responder {
      if let navigation = current as? UINavigationController {
        guard let view = navigation.view, let pop = navigation.interactiveContentPopGestureRecognizer else { return false }
        contentPop = pop
        // UIKit can use the content recognizer even for a swipe starting at the edge.
        let x = touch.location(in: view).x
        let leading = view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? view.bounds.maxX - x : x - view.bounds.minX
        return leading > 20
      }
      responder = current.next
    }
    return false
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy other: UIGestureRecognizer
  ) -> Bool {
    other === contentPop
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    other !== contentPop
  }
}
