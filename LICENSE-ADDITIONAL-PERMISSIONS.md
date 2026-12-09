# Additional permission under GNU AGPL version 3, section 7

Interesting Rocks is licensed under the GNU Affero General Public License, version 3 only (see `LICENSE`).
Its licensors grant the following additional permission, in the terms the Free Software Foundation suggests
for linking with a library that is not free software.

**Google Play services.** If you modify this Program, or any covered work, by linking or combining it with
Google Play services (or a modified version of that library), containing parts covered by the terms of the
Google APIs Terms of Service, the licensors of this Program grant you additional permission to convey the
resulting work. Corresponding Source for a non-source form of such a combination shall not include the
source code for the parts of Google Play services used as well as that of the covered work.

The Android app uses the Play services location library (`play-services-location`) to follow the phone's
position for nearby alerts; where Play services is absent it uses the phone's own location service. The
library is distributed by Google under its own terms and is not part of this Program. This permission covers
code whose copyright is held by the licensors of this Program; it does not extend to third-party code.

**Google Mobile Ads and the User Messaging Platform.** If you modify this Program, or any covered work, by
linking or combining it with the Google Mobile Ads SDK or the Google User Messaging Platform SDK (or a modified
version of those libraries, for Android or for iOS), containing parts covered by the terms of the Android Software
Development Kit License Agreement, the Google APIs Terms of Service or the other terms under which Google distributes
those libraries, the licensors of this Program grant you additional permission to convey the resulting work.
Corresponding Source for a non-source form of such a combination shall not include the source code for the parts of
the Google Mobile Ads SDK or the Google User Messaging Platform SDK used as well as that of the covered work.

An Android build of the app that shows advertisements from Google's network, AdMob, uses the Mobile Ads SDK
(`play-services-ads` and the libraries it brings) to show them and the User Messaging Platform
(`user-messaging-platform`) to ask for the person's consent first (decision I-38 of the app's design). An iPhone and
iPad build that shows them uses the same two SDKs for iOS (`GoogleMobileAds` and `UserMessagingPlatform`, from
Google's Swift packages `swift-package-manager-google-mobile-ads` and
`swift-package-manager-google-user-messaging-platform`). A build made without the AdMob ids carries none of them.
The libraries are distributed by Google under its own terms and are not part of this Program. This permission
covers code whose copyright is held by the licensors of this Program; it does not extend to third-party code.

## Earlier versions

Versions of this repository published before 9 December 2026 (the web map and its scripts) were offered under
the MIT licence, and anyone who received them then keeps that grant for those versions.

## Data and pictures

The licence covers the code. The place data keeps its sources' licences and each photo keeps its own, as the
README and the app's credits say.
