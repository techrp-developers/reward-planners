// Notification Service Extension for Reward Planners (iOS rich push images).
// Target: RewardsPlannersNotificationService, bundle id com.mpstech.rewardsplanners.NotificationService
// The server sends aps.mutable-content = 1 and apns.fcmOptions.imageUrl for image pushes
// (app/common/utils/notificationPayload.js). FirebaseMessaging downloads that image and
// attaches it. If the download fails or times out, the text-only notification is shown.
import UserNotifications
import FirebaseMessaging

class NotificationService: UNNotificationServiceExtension {
  var contentHandler: ((UNNotificationContent) -> Void)?
  var bestAttemptContent: UNMutableNotificationContent?

  override func didReceive(_ request: UNNotificationRequest,
                           withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    self.contentHandler = contentHandler
    bestAttemptContent = (request.content.mutableCopy() as? UNMutableNotificationContent)
    guard let content = bestAttemptContent else {
      contentHandler(request.content)
      return
    }
    Messaging.serviceExtension().populateNotificationContent(content, withContentHandler: contentHandler)
  }

  override func serviceExtensionTimeWillExpire() {
    // About 30 s budget exhausted: deliver whatever we have (text without image).
    if let contentHandler = contentHandler, let content = bestAttemptContent {
      contentHandler(content)
    }
  }
}
