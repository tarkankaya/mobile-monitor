const assert = require("assert");
const {
  parseLogcatLine,
  createTouchParser,
  parseLauncherApps,
  parseIOSApps,
  parseIOSDeviceIds,
  createLogcatParser,
  classifyProxyEvent,
  parseProxyBody
} = require("./server");

const readableProxyBody = parseProxyBody(
  "app_token=abc123&os_name=ios&created_at=2026-07-24T11%3A10%3A37%2B0300"
  + "&partner_params=%7B%22productId%22%3A%22E3241%22%2C%22productPrice%22%3A%22719.99%22%7D"
  + "&callback_params=%7B%22key%22%3A%22validationCheck%22%7D"
);
assert.deepEqual(readableProxyBody, {
  app_token: "abc123",
  os_name: "ios",
  created_at: "2026-07-24T11:10:37+0300",
  partner_params: {
    productId: "E3241",
    productPrice: "719.99"
  },
  callback_params: {
    key: "validationCheck"
  }
});

const proxyAddToCart = classifyProxyEvent({
  type: "network",
  title: "POST analytics.example",
  detail: "https://analytics.example/collect",
  params: {
    url: "https://analytics.example/collect",
    requestBody: "en=add_to_cart&item_id=sku-42",
    responseBody: ""
  }
});
assert.equal(proxyAddToCart.type, "ecommerce");
assert.equal(proxyAddToCart.title, "add_to_cart");
assert.equal(proxyAddToCart.params.event_name, "add_to_cart");

const proxyAnalytics = classifyProxyEvent({
  type: "network",
  title: "POST analytics.example",
  params: {
    url: "https://analytics.example/collect?en=screen_view",
    requestBody: "",
    responseBody: ""
  }
});
assert.equal(proxyAnalytics.type, "analytics");
assert.equal(proxyAnalytics.title, "screen_view");

const proxyBatch = classifyProxyEvent({
  type: "network",
  title: "POST api2.amplitude.com",
  params: {
    url: "https://api2.amplitude.com/2/httpapi",
    requestBody: JSON.stringify({
      events: [
        { event_type: "select_item", event_properties: { item_id: "one" } },
        { event_type: "select_item", event_properties: { item_id: "two" } },
        { event_type: "view_item", event_properties: { item_id: "three" } }
      ]
    }),
    responseBody: ""
  }
});
assert.equal(proxyBatch.type, "ecommerce");
assert.equal(proxyBatch.title, "select_item ×2 + view_item");
assert.deepEqual(proxyBatch.params.event_summary, {
  select_item: 2,
  view_item: 1
});

const doubleEncodedAddToCartBody = JSON.stringify(JSON.stringify({
  authorization: {
    ApplicationId: "application-id",
    Token: "secret-token"
  },
  base: {
    eventType: "AddToCart",
    screenName: "ProductDetailScreen",
    osType: "iOS"
  },
  event: {
    finalPrice: "719.99",
    productId: "F8622AX26SPBN192"
  }
}));
const parsedDoubleEncodedBody = parseProxyBody(doubleEncodedAddToCartBody);
assert.equal(parsedDoubleEncodedBody.base.eventType, "AddToCart");
assert.equal(parsedDoubleEncodedBody.event.productId, "F8622AX26SPBN192");

const proxyCamelCaseEcommerce = classifyProxyEvent({
  type: "network",
  title: "POST analytics.example",
  params: {
    url: "https://analytics.example/events",
    requestBody: doubleEncodedAddToCartBody,
    responseBody: ""
  }
});
assert.equal(proxyCamelCaseEcommerce.type, "ecommerce");
assert.equal(proxyCamelCaseEcommerce.title, "add_to_cart");
assert.deepEqual(proxyCamelCaseEcommerce.params.event_summary, {
  add_to_cart: 1
});

const proxyCustomNamedEvent = classifyProxyEvent({
  type: "network",
  title: "POST events.example",
  params: {
    url: "https://events.example/collect",
    requestBody: JSON.stringify({
      base: {
        eventType: "CampaignBannerClick"
      }
    }),
    responseBody: ""
  }
});
assert.equal(proxyCustomNamedEvent.type, "click");
assert.equal(proxyCustomNamedEvent.title, "campaign_banner_click");

const proxyScrollEvent = classifyProxyEvent({
  type: "network",
  title: "POST events.example",
  params: {
    url: "https://events.example/collect",
    requestBody: '{"event_type":"ProductListScroll"}',
    responseBody: ""
  }
});
assert.equal(proxyScrollEvent.type, "scroll");

const proxyScreenViewEvent = classifyProxyEvent({
  type: "network",
  title: "POST events.example",
  params: {
    url: "https://events.example/collect",
    requestBody: '{"event_name":"screen_view"}',
    responseBody: ""
  }
});
assert.equal(proxyScreenViewEvent.type, "load");

const proxyAdjustEvent = classifyProxyEvent({
  type: "network",
  title: "POST app.adjust.com",
  params: {
    url: "https://app.adjust.com/event",
    requestBody: "app_token=app123&event_token=evt456",
    responseBody: ""
  }
});
assert.equal(proxyAdjustEvent.type, "adjust");
assert.equal(proxyAdjustEvent.title, "Adjust evt456");

const multilineJsonBody = `{
  "event": {
    "device_os": "iOS",
    "product_id": "F8622AX26SPBN192",
    "type": "addtocart"
  },
  "uid": "KNZWB-1010218804"
}`;
assert.deepEqual(parseProxyBody(multilineJsonBody), {
  event: {
    device_os: "iOS",
    product_id: "F8622AX26SPBN192",
    type: "addtocart"
  },
  uid: "KNZWB-1010218804"
});
const proxyNestedTypeEvent = classifyProxyEvent({
  type: "network",
  title: "POST wa.wawlabs.com",
  params: {
    url: "https://wa.wawlabs.com/",
    requestBody: multilineJsonBody,
    responseBody: '{"status":"ok"}'
  }
});
assert.equal(proxyNestedTypeEvent.type, "ecommerce");
assert.equal(proxyNestedTypeEvent.title, "add_to_cart");

[
  "https://app-measurement.com/a",
  "https://app-analytics-services.com/a",
  "https://app-analytics-services-att.com/a",
  "https://firebaselogging-pa.googleapis.com/v1/firelog/legacy/batchlog"
].forEach((url) => {
  const firebaseProxyEvent = classifyProxyEvent({
    type: "network",
    title: `POST ${new URL(url).hostname}`,
    params: {
      url,
      requestBody: "<binary payload: application/x-protobuf, 128 bytes>",
      responseBody: ""
    }
  });
  assert.equal(firebaseProxyEvent.type, "analytics");
  assert.equal(firebaseProxyEvent.title, "Firebase upload");
  assert.equal(firebaseProxyEvent.params.firebase_endpoint, true);
});

assert.deepEqual(parseIOSDeviceIds(
  "00008110-001234567890801E\ninvalid line\n00008030-000A12345678902E\n"
), ["00008110-001234567890801E", "00008030-000A12345678902E"]);

const iosApps = parseIOSApps([
  "CFBundleIdentifier, CFBundleVersion, CFBundleDisplayName",
  'com.example.shop, "42", "Example Shop"',
  'Package: com.example.payments - Version: 3 - Name: Example Pay'
].join("\n"));
assert.deepEqual(iosApps.map((app) => app.packageName), [
  "com.example.payments",
  "com.example.shop"
]);
assert.equal(iosApps[1].label, "Example Shop");

const launcherApps = parseLauncherApps(
  "package:com.example.shop\npackage:com.example.background\npackage:com.example.payments",
  "3 activities found:\n  Activity #0:\n    com.example.shop/.MainActivity\n  Activity #1:\n    com.android.settings/.Settings\n  Activity #2:\n    com.example.payments/com.example.payments.LauncherActivity"
);
assert.deepEqual(launcherApps.map((app) => app.packageName), [
  "com.example.payments",
  "com.example.shop"
]);
assert.equal(launcherApps[0].activity, "com.example.payments.LauncherActivity");

const event = parseLogcatLine(
  "07-09 16:05:21.145 V/FA-SVC  (13325): name=view_item_list, params=Bundle[{item_list_name=Listing, currency=TRY, list_of_item_count=86, cd_country=TR}]"
);

const diagnosticUrl = 'https://console.firebase.google.com/project/defacto-flutter-app/performance/app/android:com.defacto.android/troubleshooting/trace/DURATION_TRACE/tr_native_catalog_page_load?utm_source=perf-android-sdk&utm_medium=android-ide';
for (const line of [
  `11-11 01:48:55.001 D/FirebasePerformance (13325): Logging trace metric: tr_native_catalog_page_load. View trace at ${diagnosticUrl}`,
  `11-11 01:48:55.001 D/App (13325): Trace report: ${diagnosticUrl}`,
  '11-11 01:48:55.001 I/chromium (13325): Resource fetched: https://shop.example/assets/page_load.js',
  '11-11 01:48:55.001 D/App (13325): Debug reference https://docs.example/navigation/webview/page',
  '11-11 01:48:55.001 E/WebView (13325): onPageStarted failed: net::ERR_CONNECTION_RESET https://shop.example/cart'
]) assert.equal(parseLogcatLine(line), null, 'Diagnostics, resource URLs, and failed navigation are not page changes');

for (const message of [
  'D/WebView (13325): onPageStarted https://shop.example/cart',
  'D/WebView (13325): onPageFinished https://shop.example/cart',
  'D/Browser (13325): Navigating to https://shop.example/cart',
  'D/App (13325): Page loaded: https://shop.example/cart',
  'D/App (13325): URL changed: https://shop.example/cart',
  'App[123:456] WKWebView didFinishNavigation https://shop.example/cart'
]) {
  const page = parseLogcatLine(`11-11 01:48:55.001 ${message}`);
  assert.equal(page?.type, 'page', 'Explicit WebView/browser navigation is preserved');
  assert.equal(page.detail, 'https://shop.example/cart');
}

assert.equal(event.type, "ecommerce");
assert.equal(event.title, "view_item_list");
assert.deepEqual(event.params, {
  item_list_name: "Listing",
  currency: "TRY",
  list_of_item_count: 86,
  cd_country: "TR"
});

const nestedEvent = parseLogcatLine(
  "07-09 16:21:10.301 V/FA-SVC  (13325): name=view_item_list, params=Bundle[{items=[Bundle[{item_name=SLOT1, item_brand=Defacto, item_variant=Mint, referrer_item_list_name=Home Screen-Erkek Yeni Ne Var Bu Hafta Slider, index=2, price=999.99, item_category=, item_category2=, item_category3=, item_id=H9771AX26HSGN1156, origin=app}]], currency=TRY, list_of_item_count=86, cd_country=TR}]"
);

assert.equal(nestedEvent.type, "ecommerce");
assert.equal(nestedEvent.title, "view_item_list");
assert.deepEqual(nestedEvent.params, {
  items: [
    {
      item_name: "SLOT1",
      item_brand: "Defacto",
      item_variant: "Mint",
      referrer_item_list_name: "Home Screen-Erkek Yeni Ne Var Bu Hafta Slider",
      index: 2,
      price: 999.99,
      item_category: "",
      item_category2: "",
      item_category3: "",
      item_id: "H9771AX26HSGN1156",
      origin: "app"
    }
  ],
  currency: "TRY",
  list_of_item_count: 86,
  cd_country: "TR"
});

const loginEvent = parseLogcatLine(
  "07-09 16:25:10.301 V/FA-SVC  (13325): name=login, params=Bundle[{method=phone, cd_country=TR}]"
);

assert.equal(loginEvent.type, "analytics");
assert.equal(loginEvent.title, "login");
assert.equal(loginEvent.detail, "phone");
assert.deepEqual(loginEvent.params, {
  method: "phone",
  cd_country: "TR"
});

const customEvent = parseLogcatLine(
  "07-09 16:26:10.301 V/FA (13325): Logging event (FE): custom_campaign_open, Bundle[{content_type=hero}]"
);

assert.equal(customEvent.type, "analytics");
assert.equal(customEvent.title, "custom_campaign_open");
assert.deepEqual(customEvent.params, { content_type: "hero" });

assert.equal(
  parseLogcatLine("07-09 16:27:10.301 D/App (13325): user name=login"),
  null
);

const firebaseEvent = parseLogcatLine(
  "07-13 21:11:05.133 V/FA-SVC (5290): Logging event: origin=app,name=screen_view(_vs),params=Bundle[{ga_screen(_sn)=Account Screen, cd_country=TR}]"
);
assert.equal(firebaseEvent.title, "screen_view");
assert.equal(firebaseEvent.params["ga_screen(_sn)"], "Account Screen");

const preciseIdEvent = parseLogcatLine(
  "07-13 21:11:05.133 V/FA-SVC (5290): name=screen_view, params=Bundle[{ga_screen_id(_si)=6180951243998639261}]"
);
assert.equal(preciseIdEvent.params["ga_screen_id(_si)"], "6180951243998639261");

const formattedDecimalEvent = parseLogcatLine(
  "07-13 21:11:05.133 V/FA-SVC (5290): name=custom_value, params=Bundle[{value=139.0, ratio=12.50}]"
);
assert.equal(formattedDecimalEvent.params.value, "139.0");
assert.equal(formattedDecimalEvent.params.ratio, "12.50");

assert.equal(
  parseLogcatLine("07-13 21:11:05.736 V/FA-SVC (5290):       name: ga_session_id(_sid)"),
  null
);
assert.equal(
  parseLogcatLine("07-13 21:11:05.124 V/FA-SVC (5290): EES was not applied to event: login"),
  null
);

const multilineEvents = [];
const parseMultilineLog = createLogcatParser((value) => multilineEvents.push(value));
[
  "07-22 10:40:28.898 V/FA-SVC (5290): event {",
  "07-22 10:40:28.898 V/FA-SVC (5290):   name: user_engagement(_e)",
  "07-22 10:40:28.898 V/FA-SVC (5290):   param {",
  "07-22 10:40:28.898 V/FA-SVC (5290):     name: ga_screen(_sn)",
  "07-22 10:40:28.898 V/FA-SVC (5290):     string_value: Product Detail Screen",
  "07-22 10:40:28.898 V/FA-SVC (5290):   }",
  "07-22 10:40:28.898 V/FA-SVC (5290):   param {",
  "07-22 10:40:28.898 V/FA-SVC (5290):     name: engagement_time_msec(_et)",
  "07-22 10:40:28.898 V/FA-SVC (5290):     int_value: 44841",
  "07-22 10:40:28.898 V/FA-SVC (5290):   }",
  "07-22 10:40:28.898 V/FA-SVC (5290): }"
].forEach(parseMultilineLog);
assert.equal(multilineEvents.length, 1);
assert.equal(multilineEvents[0].type, "analytics");
assert.equal(multilineEvents[0].title, "user_engagement");
assert.equal(multilineEvents[0].detail, "Product Detail Screen");
assert.deepEqual(multilineEvents[0].params, {
  "ga_screen(_sn)": "Product Detail Screen",
  "engagement_time_msec(_et)": 44841
});

const adjustParameterEvent = parseLogcatLine(
  "07-13 21:12:05.124 V/Adjust (5290): event_token      abc123"
);
assert.equal(adjustParameterEvent.type, "adjust");
assert.equal(adjustParameterEvent.title, "Adjust event");
assert.equal(adjustParameterEvent.detail, "abc123");
assert.equal(adjustParameterEvent.params.event_token, "abc123");

const adjustResponseEvent = parseLogcatLine(
  '07-13 21:12:06.124 V/Adjust (5290): Response: {"adid":"device-id","message":"Event tracked \'g3mfiw\'","timestamp":"2026-07-13T18:12:06Z"}'
);
assert.equal(adjustResponseEvent.type, "adjust");
assert.equal(adjustResponseEvent.title, "Adjust event tracked");
assert.equal(adjustResponseEvent.detail, "g3mfiw");
assert.equal(adjustResponseEvent.params.adid, "device-id");
assert.equal(adjustResponseEvent.params.event_token, "g3mfiw");

assert.equal(
  parseLogcatLine("07-13 21:12:07.124 V/Adjust (5290): Foreground timer starting"),
  null
);

const iosFirebaseEvent = parseLogcatLine(
  "2026-07-22 12:00:00.000 ExampleApp[123:456] [FirebaseAnalytics][I-ACS023072] Logging event: origin, name, params: app, view_item, { item_id = SKU-1; }"
);
assert.equal(iosFirebaseEvent.type, "ecommerce");
assert.equal(iosFirebaseEvent.title, "view_item");

const iosAdjustEvent = parseLogcatLine(
  "2026-07-22 12:00:01.000 ExampleApp[123:456] [Adjust]: event_token abc123"
);
assert.equal(iosAdjustEvent.type, "adjust");
assert.equal(iosAdjustEvent.params.event_token, "abc123");

const touches = [];
const parseTouch = createTouchParser((value) => touches.push(value));
parseTouch("[ 123.000] /dev/input/event2: EV_ABS ABS_MT_TRACKING_ID 0000002a");
parseTouch("[ 123.001] /dev/input/event2: EV_ABS ABS_MT_POSITION_X 00000100");
parseTouch("[ 123.002] /dev/input/event2: EV_ABS ABS_MT_POSITION_Y 00000200");
parseTouch("[ 123.050] /dev/input/event2: EV_ABS ABS_MT_TRACKING_ID ffffffff");
assert.equal(touches.length, 1);
assert.equal(touches[0].type, "click");
assert.equal(touches[0].detail, "x 256, y 512");

// Coordinates from a second virtual display must not alter the first gesture.
parseTouch("[ 123.100] /dev/input/event2: EV_ABS ABS_MT_TRACKING_ID 0000002c");
parseTouch("[ 123.101] /dev/input/event2: EV_ABS ABS_MT_POSITION_X 00000100");
parseTouch("[ 123.102] /dev/input/event3: EV_ABS ABS_MT_TRACKING_ID 0000003c");
parseTouch("[ 123.103] /dev/input/event3: EV_ABS ABS_MT_POSITION_X 00007000");
parseTouch("[ 123.104] /dev/input/event3: EV_ABS ABS_MT_POSITION_Y 00007000");
parseTouch("[ 123.105] /dev/input/event2: EV_ABS ABS_MT_POSITION_Y 00000200");
parseTouch("[ 123.106] /dev/input/event2: EV_ABS ABS_MT_TRACKING_ID ffffffff");
assert.equal(touches.length, 2);
assert.equal(touches[1].type, "click");
assert.equal(touches[1].detail, "x 256, y 512");
parseTouch("[ 123.107] /dev/input/event3: EV_ABS ABS_MT_TRACKING_ID ffffffff");

parseTouch("[ 124.000] /dev/input/event2: EV_ABS ABS_MT_TRACKING_ID 0000002b");
parseTouch("[ 124.001] /dev/input/event2: EV_ABS ABS_MT_POSITION_X 00000100");
parseTouch("[ 124.002] /dev/input/event2: EV_ABS ABS_MT_POSITION_Y 00000200");
parseTouch("[ 124.010] /dev/input/event2: EV_ABS ABS_MT_POSITION_Y 00000400");
parseTouch("[ 124.050] /dev/input/event2: EV_ABS ABS_MT_TRACKING_ID ffffffff");
assert.equal(touches.length, 4);
assert.equal(touches[3].type, "scroll");
assert.match(touches[3].detail, /^down /);

console.log("parser test OK");
