# Product links

Apply `server/migrations/20261226_01_member_shares.sql` before deploying the API.
Forward GET and POST under `https://rewardplanners.com/api/crm/v1/shares`
to Express. The API also accepts the prefix without `/api/crm`.
Exclude token paths from proxy logs and CDN caches.

* Authenticated `POST /v1/shares` accepts `{"type":"product","id":123}` and returns a URL.
* Public `GET /v1/shares/:token` displays installation and sign-in instructions.
* Authenticated `POST /v1/shares/:token/resolve` returns the product destination.
  Successful resolutions increment the counter, including repeat opens.
  These counts do not establish unique visitors or referral eligibility.

Links expire after 30 days. Both accounts must have active employment records
at the original company. Only searchable, visible, approved catalog products
are eligible. To withdraw a link set its row's revoked_at to UTC_TIMESTAMP().
This feature does not protect other catalog APIs.

## Domain setup

Merge the following entries into the existing HTTPS domain association files.
Serve as JSON directly at the domain root under `.well-known/`.

For `assetlinks.json`, use the actual Play app signing certificate fingerprint.

```json
[{"relation":["delegate_permission/common.handle_all_urls"],"target":{
  "namespace":"android_app","package_name":"com.rewardsplanners",
  "sha256_cert_fingerprints":["REPLACE_WITH_PLAY_SIGNING_SHA256"]
}}]
```

For `apple-app-site-association`, confirm the signed app identifier and
enable Associated Domains on the provisioning profile.

```json
{"applinks":{"apps":[],"details":[{
  "appID":"W2JCTWQZLY.com.mpstech.rewardsplanners",
  "paths":["/api/crm/v1/shares/*"]
}]}}
```

The landing page has an Android store link. Add the published iOS listing
when available. After installation reopen the original link. Pending links
survive login in memory only. The mobile debug configuration currently targets
live APIs. Use a local debug override when testing with the local database.

## Verification

Run `node --test tests/memberShares.test.js` from server with
`SHARE_TEST_DATABASE` set to a local database name. The suite uses temporary
tables on a loopback connection. Run `npx jest --runInBand memberShares`
in the mobile repository. Test cold and warm launches on signed devices,
including logged-out OTP, expired links, a different employer and a hidden
product. Confirm the public page has no product or employee details.
