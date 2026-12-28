let spots = [];
const SUPABASE_URL = "https://fugibstqzkmzplqrpovn.supabase.co";
const SUPABASE_KEY = "sb_publishable_CM7-Kj4GEFY0oG2EI3t-XQ_MijxwUcZ";

const supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_KEY
);

// =========================
// spots読み込み処理
// =========================
async function loadSpots() {

  const { data, error } = await supabaseClient
    .from("spots")
    .select("*");

  if (error) {
    console.error(error);
    return [];
  }

  console.log(data);

  console.log(
    JSON.stringify(data, null, 2)
  );

return data.map(spot => ({

  id: spot.id,
  name: spot.name,
  lat: spot.lat == null ? NaN : Number(spot.lat),
  lng: spot.lng == null ? NaN : Number(spot.lng),
  imageUrl: spot.image_url,
  imageMetadata: spot.image_metadata || null,
  guideData: spot.guide_data,
  officialUrl: spot.guide_data?.officialUrl || "",

  catchCopy: spot.guide_data.catchCopy,
  topReason: spot.guide_data.topReason,
  highlightPoints: spot.guide_data.highlightPoints

}));

}

// =========================
// 設定値
// =========================

// 案内方式と距離設定
// moving: 歩きながら近くを案内（約100m）
// explore: 周辺探索（徒歩300m／自転車1km）
// drive: 従来のドライブ案内を維持
const TRAVEL_MODES = {
  walk: { triggerDistance: 300, leaveDistance: 350 },
  bicycle: { triggerDistance: 1000, leaveDistance: 1200 },
  drive: { triggerDistance: 5000, leaveDistance: 5500 }
};
const MOVING_GUIDE_DISTANCE = 100;
const MOVING_LEAVE_DISTANCE = 130;
let guideMode = "moving";
let selectedTravelMode = "walk";
let triggerDistance = MOVING_GUIDE_DISTANCE;
let leaveDistance = MOVING_LEAVE_DISTANCE;

// GPSの揺れを抑える短い滞在確認
const STAY_TIME = 1 * 1000;

// ドライブモードだけ従来のクールタイムを維持
const GUIDE_COOLDOWN = 5 * 60 * 1000;


// =========================
// 状態管理
// =========================

let language = "ja";

// 現在対象スポット
let currentSpot = null;
let latestGpsPosition = null;

// 接近開始時間
let enterTime = null;

// ドライブモードのスポット別クールタイム
const lastGuideTime = {};

// 利用者が「ほかをみる」を選んだスポット
const ignoredSpots = new Set();

// ドライブモードで「行ってみる」を選んだスポット
const visitedSpots = new Set();

// 歩きながら案内で、同一セッション中に一度紹介したスポット
const shownSpots = new Set();

// 明示的に保存したスポット（この端末・ブラウザ内）
const SAVED_SPOTS_KEY = "tabitsuzuki_saved_spot_ids_v1";
let savedSpotIds = new Set();
let guideReturnScreen = "searchPanel";
let nearbyExploreItems = [];
let nearbyExploreIndex = 0;
let navigationReturnScreen = "searchPanel";
let spotMap = null;
let spotMapMarkers = null;
let currentLocationMarker = null;
let spotMapWatchId = null;
let spotMapFollowCurrentLocation = true;
let spotMapProgrammaticViewChange = false;
let spotMapInteractionHandlersAttached = false;

// 案内中フラグ
let guideActive = false;

// GoogleMap案内中
let guidePaused = false;

let watchId = null;

// スポット情報表示状態
let spotInfoOpen = true;

// =========================
// 利用ログ・自動終了管理
// =========================

// 最後にユーザーが操作した時刻
let lastActivityAt = null;

// 無操作で終了する時間
// 15分 = 15 × 60 × 1000ミリ秒
const INACTIVITY_LIMIT =
    15 * 60 * 1000;

// 自動終了チェック用タイマー
let inactivityTimer = null;

// =========================
// AIチャット履歴
// =========================
let chatHistory = [];

// =========================
// ユーザータイプ
// =========================
const LAST_MENU_SETTINGS_KEY = "tabitsuzuki_last_menu_settings_v1";
let selectedTravelStyle = "walk";
let walkGuideMode = "moving";

function applyGuideMode() {
    if (guideMode === "moving") {
        selectedTravelMode = "walk";
        triggerDistance = MOVING_GUIDE_DISTANCE;
        leaveDistance = MOVING_LEAVE_DISTANCE;
        document.getElementById("startGuideBtn").textContent = "▶ 歩きながら案内を始める";
    } else if (guideMode === "explore") {
        selectedTravelMode = selectedTravelStyle === "bicycle" ? "bicycle" : "walk";
        const settings = TRAVEL_MODES[selectedTravelMode];
        triggerDistance = settings.triggerDistance;
        leaveDistance = settings.leaveDistance;
        document.getElementById("startGuideBtn").textContent = "🗺 周辺の寄り道先を探す";
    } else {
        selectedTravelMode = "drive";
        triggerDistance = TRAVEL_MODES.drive.triggerDistance;
        leaveDistance = TRAVEL_MODES.drive.leaveDistance;
        document.getElementById("startGuideBtn").textContent = "🚗 ドライブの寄り道先を探す";
    }

    slider.value = triggerDistance;
    distanceValue.textContent = triggerDistance;
    currentSpot = null;
    enterTime = null;
    console.log("案内方式:", guideMode, "移動:", selectedTravelMode, "距離:", triggerDistance);
}

function showWizardStep(step) {
    [1, 2, 3].forEach(number => {
        document.getElementById(`wizardStep${number}`).style.display =
            number === step ? "flex" : "none";
        const actions = document.getElementById(`wizardActionsStep${number}`);
        if (actions) actions.style.display = number === step ? "flex" : "none";
    });
    const startPanel = document.getElementById("startPanel");
    startPanel.scrollTop = 0;
}

function renderGuideChoiceStep() {
    const options = document.getElementById("guideChoiceOptions");
    const prompt = document.getElementById("guideChoicePrompt");
    const description = document.getElementById("guideChoiceDescription");

    if (selectedTravelStyle === "walk") {
        guideMode = walkGuideMode;
        options.style.display = "flex";
        prompt.textContent = "案内方法は？";
        description.textContent = guideMode === "moving"
            ? "近づいたスポットを自動案内（約100m）"
            : "周辺から行き先を選ぶ（徒歩約300m）";
    } else if (selectedTravelStyle === "bicycle") {
        guideMode = "explore";
        options.style.display = "none";
        prompt.textContent = "自転車で周辺を探索";
        description.textContent = "周辺約1kmから行き先を選べます";
    } else {
        guideMode = "drive";
        options.style.display = "none";
        prompt.textContent = "ドライブガイド";
        description.textContent = "周辺約5kmの候補を近い順に表示。横にスワイプして選べます";
    }

    document.querySelectorAll(".guideModeBtn").forEach(button => {
        button.classList.toggle("selected", button.dataset.guideMode === guideMode);
    });
    applyGuideMode();
}

function saveLastMenuSettings() {
    try {
        localStorage.setItem(LAST_MENU_SETTINGS_KEY, JSON.stringify({
            userType,
            travelStyle: selectedTravelStyle,
            guideMode: selectedTravelStyle === "walk" ? walkGuideMode : guideMode
        }));
        document.getElementById("repeatLastSettingsBtn").style.display = "block";
    } catch (error) {
        console.warn("前回の設定を保存できませんでした:", error);
    }
}

function restoreLastMenuSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(LAST_MENU_SETTINGS_KEY) || "null");
        if (!saved) return false;

        const validPurpose = Array.from(document.querySelectorAll(".typeBtn"))
            .some(button => button.dataset.type === saved.userType);
        if (validPurpose) {
            userType = saved.userType;
            document.querySelectorAll(".typeBtn").forEach(button => {
                button.classList.toggle("selected", button.dataset.type === userType);
            });
        }

        if (["walk", "bicycle", "drive"].includes(saved.travelStyle)) {
            selectedTravelStyle = saved.travelStyle;
        }
        document.querySelectorAll(".travelStyleBtn").forEach(button => {
            button.classList.toggle("selected", button.dataset.travelStyle === selectedTravelStyle);
        });

        if (selectedTravelStyle === "walk") {
            walkGuideMode = saved.guideMode === "explore" ? "explore" : "moving";
            guideMode = walkGuideMode;
        } else if (selectedTravelStyle === "bicycle") {
            guideMode = "explore";
        } else {
            guideMode = "drive";
        }

        applyGuideMode();
        return true;
    } catch (error) {
        console.warn("前回の設定を読み込めませんでした:", error);
        return false;
    }
}

document.getElementById("toWizardStep2Btn").addEventListener("click", () => {
    showWizardStep(2);
});

document.getElementById("backToWizardStep1Btn").addEventListener("click", () => {
    showWizardStep(1);
});

document.getElementById("toWizardStep3Btn").addEventListener("click", () => {
    renderGuideChoiceStep();
    showWizardStep(3);
});

document.getElementById("backToWizardStep2Btn").addEventListener("click", () => {
    showWizardStep(2);
});

document.querySelectorAll(".travelStyleBtn").forEach(button => {
    button.addEventListener("click", function () {
        selectedTravelStyle = this.dataset.travelStyle;
        document.querySelectorAll(".travelStyleBtn").forEach(item => {
            item.classList.toggle("selected", item === this);
        });
    });
});

document.querySelectorAll(".guideModeBtn").forEach(button => {
    button.addEventListener("click", function () {
        if (selectedTravelStyle !== "walk") return;
        guideMode = this.dataset.guideMode;
        walkGuideMode = guideMode;
        document.querySelectorAll(".guideModeBtn").forEach(item => {
            item.classList.toggle("selected", item === this);
        });
        renderGuideChoiceStep();
    });
});

document.getElementById("repeatLastSettingsBtn").addEventListener("click", () => {
    if (restoreLastMenuSettings()) {
        document.getElementById("startGuideBtn").click();
    }
});

let userType = "グルメ";

// =========================
// 利用ログ
// =========================

let usageLogId = null;
let usageStartedAt = null;
let usageGuideCount = 0;
let usageGoCount = 0;

// =========================
// スライダー
// =========================

const slider =
  document.getElementById(
    "distanceSlider"
  );

const distanceValue =
  document.getElementById(
    "distanceValue"
  );

slider.addEventListener(
  "input",
  function () {

    triggerDistance = Number(slider.value);
    const leaveBuffer = guideMode === "moving"
        ? MOVING_LEAVE_DISTANCE - MOVING_GUIDE_DISTANCE
        : TRAVEL_MODES[selectedTravelMode].leaveDistance - TRAVEL_MODES[selectedTravelMode].triggerDistance;
    leaveDistance = triggerDistance + leaveBuffer;
    distanceValue.textContent = triggerDistance;

  }
);


// =========================
applyGuideMode();
if (restoreLastMenuSettings()) {
    document.getElementById("repeatLastSettingsBtn").style.display = "block";
}

// GPS監視開始
// =========================

function startWatch() {

  if (!navigator.geolocation) {

    alert("GPS非対応");
    return;

  }

watchId =
    navigator.geolocation.watchPosition(
        success,
        error,

    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0
    }

  );

  setStatus("GPS監視開始 version4");

}


// =========================
// GPS成功
// =========================

function success(position) {

    const lat =
        position.coords.latitude;

    const lng =
        position.coords.longitude;

    setStatus(
        `現在地: ${lat.toFixed(5)}, ${lng.toFixed(5)}`
    );

    // 最初に取得したGPSを開始地点として記録
    if (
        usageLogId !== null &&
        usageStartedAt !== null
    ) {

        setUsageStartLocation(lat, lng);

    }

    latestGpsPosition = { lat, lng };
    updateGuideDistance(lat, lng);
    processNearestSpot(lat, lng);

}

// =========================
// 利用開始地点を記録
// =========================

let usageStartLocationRecorded = false;

async function setUsageStartLocation(
    lat,
    lng
) {

    if (usageStartLocationRecorded) {
        return;
    }

    usageStartLocationRecorded = true;

    const { error } = await supabaseClient
        .from("usage_logs")
        .update({

            start_lat: lat,
            start_lng: lng

        })
        .eq("id", usageLogId);

    if (error) {

        console.error(
            "開始地点記録エラー:",
            error
        );

        usageStartLocationRecorded = false;

        return;
    }

    console.log(
        "開始地点を記録:",
        lat,
        lng
    );

}

// =========================
// 最寄りスポット処理
// =========================

function processNearestSpot(
  currentLat,
  currentLng
) {
if (guidePaused) {
    console.log("探索停止中");
    return;
}

if (guideActive) {
    console.log("案内中");
    return;
}
  let nearest = null;
  let minDistance = Infinity;

  // 最短距離スポット探索
  for (const spot of spots) {

    if (
      ignoredSpots.has(spot.id)
      ||
      visitedSpots.has(spot.id)
      ||
      (guideMode === "moving" && shownSpots.has(spot.id))
    ) {
      continue;
    }

    const distance = getDistance(
      currentLat,
      currentLng,
      spot.lat,
      spot.lng
    );

    if (distance < minDistance) {

      minDistance = distance;
      nearest = spot;

    }

  }

  // 歩きながら案内では、現在地の案内開始距離内に
  // 未案内スポットがないことを知らせる。探索自体は継続する。
  if (guideMode === "moving") {
    const searchMessage = document.getElementById("searchMessage");
    if (!nearest || minDistance > triggerDistance) {
      const radius = Math.round(triggerDistance).toLocaleString();
      searchMessage.textContent =
        `現在地から${radius}m以内に、未案内のおすすめスポットはありません。歩き続けると、新しいスポットが見つかることがあります。`;
    } else {
      searchMessage.textContent = "おすすめスポットを探しています";
    }
  }

  if (!nearest) return;

  // UI表示
  document.getElementById(
    "nearestSpot"
  ).textContent =

    `最寄りスポット:
     ${nearest.name}
     (${minDistance.toFixed(1)}m)`;


  // =====================
  // 接近判定
  // =====================

  if (minDistance <= triggerDistance) {

    // 新スポット接近
    if (
      !currentSpot ||
      currentSpot.id !== nearest.id
    ) {

      currentSpot = nearest;

      enterTime = Date.now();

      console.log(
        "接近開始:",
        nearest.name
      );

    }

    const stayMs =
      Date.now() - enterTime;

    document.getElementById(
      "stayTime"
    ).textContent =

      `滞在時間:
       ${(stayMs / 1000).toFixed(1)}秒`;



    // =====================
    // 滞在成立
    // =====================

    if (stayMs >= STAY_TIME) {

      const last = lastGuideTime[nearest.id] || 0;
      const now = Date.now();

      // 歩きながら案内には時間・移動距離による待ち時間を設けない。
      // ドライブモードは従来の5分クールタイムを維持する。
      const canGuide = guideMode !== "drive" || now - last > GUIDE_COOLDOWN;

      if (canGuide) {
        startGuide(nearest);
        if (guideMode === "drive") {
          lastGuideTime[nearest.id] = now;
        }
      }

    }

  }

  // =====================
  // 離脱判定
  // =====================

  else {

    if (
      currentSpot &&
      minDistance >
      leaveDistance
    ) {

      console.log(
        "離脱:",
        currentSpot.name
      );

      currentSpot = null;

      enterTime = null;

      document.getElementById(
        "stayTime"
      ).textContent =
        "滞在時間: 0秒";

    }

  }

}



// =========================
// 案内処理
// =========================
let currentGuideText = "";

async function startGuide(spot){

    guideReturnScreen = "searchPanel";
    if (guideMode === "moving") {
        shownSpots.add(spot.id);
    }
    guideActive = true;
    guidePaused = false;
    currentSpot = spot;

    let guideText = "";

    try{

        guideText = await createGuide(spot);

    }catch(e){

        console.error(e);

        guideText =
            "通信状態が不安定です。もう一度お試しください。";

    }

    currentGuideText = guideText;

    showGuidePanel(guideText, spot);

    // =========================
    // 案内回数を記録
    // =========================
    await incrementGuideCount();

    playNotification();
}

// =========================
// 距離計算
// =========================

function getDistance(
  lat1,
  lng1,
  lat2,
  lng2
) {

  const R = 6371000;

  const dLat =
    toRad(lat2 - lat1);

  const dLng =
    toRad(lng2 - lng1);

  const a =

    Math.sin(dLat / 2) *
    Math.sin(dLat / 2)

    +

    Math.cos(toRad(lat1)) *
    Math.cos(toRad(lat2))

    *

    Math.sin(dLng / 2) *
    Math.sin(dLng / 2);

  const c =

    2 * Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a)
    );

  return R * c;

}

// 案内中のスポットまでの直線距離をGPS更新ごとに表示する。
function updateGuideDistance(currentLat, currentLng) {
  const distanceElement = document.getElementById("guideDistance");
  if (!distanceElement) return;

  // 今回の距離表示は「歩きながら近くを案内」の画面だけに限定する。
  if (guideMode !== "moving" || !guideActive || !currentSpot) {
    distanceElement.style.display = "none";
    return;
  }

  distanceElement.style.display = "block";
  if (!Number.isFinite(currentLat) || !Number.isFinite(currentLng)) {
    distanceElement.textContent = "現在地を取得しています...";
    return;
  }

  const distance = getDistance(currentLat, currentLng, currentSpot.lat, currentSpot.lng);
  distanceElement.textContent = "現在地から約" + Math.round(distance).toLocaleString() + "m（直線距離）";
}


// =========================
// 度→ラジアン
// =========================

function toRad(value) {

  return value *
    Math.PI / 180;

}


// =========================
// ステータス表示
// =========================

function setStatus(text) {

  document.getElementById(
    "status"
  ).textContent = text;

}


// =========================
// GPSエラー
// =========================

function error(err) {

  console.error(err);

  alert("GPS取得失敗");

}

function speakGuide(text){

  // 前回の読み上げを停止
  speechSynthesis.cancel();

  // 音声一覧を取得
  const voices = speechSynthesis.getVoices();

  console.log(voices);

  const speech = new SpeechSynthesisUtterance(text);

  speech.lang = "ja-JP";
  speech.rate = 1.0;
  speech.pitch = 1.0;
  speech.volume = 1.0;

  // 日本語音声があれば設定
  const jaVoice = voices.find(v => v.lang.startsWith("ja"));

  if (jaVoice) {
    speech.voice = jaVoice;
  }

  speech.onerror = (e) => {
    console.log("Speech Error", e);
  };

  speech.onstart = () => {
    console.log("Speech Start");
  };

  speech.onend = () => {
    console.log("Speech End");
  };

  speechSynthesis.speak(speech);
}

function showGuidePanel(
  text,
  spot
){
  document.getElementById(
      "searchPanel"
  ).style.display="none";

  document.getElementById(
    "guidePanel"
  ).style.display = "block";

  document.getElementById(
    "spotImage"
  ).src =
    spot.imageUrl;

  const imageCredit = document.getElementById("spotImageAttribution");
  imageCredit.replaceChildren();
  const creditText = spot.imageMetadata?.attribution || spot.imageMetadata?.credit || "";
  if (creditText && creditText !== "表示不要") {
    imageCredit.append(document.createTextNode(creditText));
    const addCreditLink = (label, url) => {
      if (!url || !/^https:\/\//i.test(url)) return;
      const link = document.createElement("a");
      link.href = url;
      link.textContent = label;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      imageCredit.append(document.createTextNode(" · "), link);
    };
    addCreditLink("出典", spot.imageMetadata?.source_page_url);
    addCreditLink("ライセンス", spot.imageMetadata?.license_url);
    imageCredit.hidden = false;
  } else {
    imageCredit.hidden = true;
  }

  document.getElementById(
    "guideTitle"
  ).textContent =
    spot.name;

  updateGuideDistance(
    latestGpsPosition?.lat,
    latestGpsPosition?.lng
  );

  document.getElementById(
    "guideMessage"
  ).textContent =
    text;

    spotInfoOpen = true;

document
.getElementById("spotInfo")
.style.display = "block";

document
.getElementById("toggleSpotBtn")
.textContent =
    `📍 ${spot.name} ▲`;

  updateSaveButton();
  const ignoreButton = document.getElementById("ignoreBtn");
  if (ignoreButton) {
    ignoreButton.textContent = guideReturnScreen === "searchPanel" ? "❌ ほかをみる" : "一覧に戻る";
  }
}


document
.getElementById("goBtn")
.addEventListener("click", function () {

    if (!currentSpot) return;

    updateLastActivity();
    navigationReturnScreen = guideReturnScreen;
    // =========================
    // 「行ってみる」カウント
    // =========================

    usageGoCount++;

    updateUsageLog();

    const url = "https://www.google.com/maps/dir/?api=1&destination="
        + currentSpot.lat + "," + currentSpot.lng;

    guidePaused = true;

    if (guideMode === "drive") {
        // ドライブは訪問済みに登録し、戻ったときも同じ施設詳細を表示したままにする。
        // 詳細を閉じるまでは次の施設を自動表示せず、閉じた後に次の候補へ進む。
        visitedSpots.add(currentSpot.id);
        guideActive = true;
        guidePaused = false;
        document.getElementById("resumeScreen").style.display = "none";
    } else {
        // 徒歩の案内・周辺探索は、地図から戻っても同じ詳細を表示して保留する
        guideActive = true;
        document.getElementById("resumeScreen").style.display = "none";
    }

    window.open(url, "_blank");

});


document
.getElementById("ignoreBtn")
.addEventListener(
    "click",
    function(){

        // ユーザー操作を記録
        updateLastActivity();

        // 自動案内から「ほかをみる」を選んだ場合だけ、次回以降の自動案内対象から除外
        if (guideReturnScreen === "searchPanel") {
            ignoredSpots.add(currentSpot.id);
        }

        closeGuide();
    }
);


function closeGuide(){

  document.getElementById("guidePanel").style.display = "none";
  guideActive = false;
  guidePaused = false;
  currentSpot = null;
  const guideDistance = document.getElementById("guideDistance");
  if (guideDistance) {
    guideDistance.textContent = "";
    guideDistance.style.display = "none";
  }
  enterTime = null;
  spotInfoOpen = true;

  document.getElementById("spotMapScreen").style.display = "none";
  document.getElementById("savedSpotsScreen").style.display = "none";
  document.getElementById("nearbyExploreScreen").style.display = "none";

  if (guideReturnScreen === "spotMapScreen") {
    document.getElementById("spotMapScreen").style.display = "flex";
    if (spotMap) setTimeout(() => spotMap.invalidateSize(), 100);
    startSpotMapWatch();
  } else if (guideReturnScreen === "savedSpotsScreen") {
    document.getElementById("savedSpotsScreen").style.display = "block";
    renderSavedSpots();
  } else if (guideReturnScreen === "nearbyExploreScreen") {
    document.getElementById("nearbyExploreScreen").style.display = "flex";
  } else if (guideReturnScreen === "startPanel") {
    document.getElementById("startPanel").style.display = "flex";
  } else {
    document.getElementById("searchPanel").style.display = "block";
    document.getElementById("searchMessage").textContent = "おすすめスポットを探しています";
  }
}

// =========================
// AI案内生成
// =========================

async function generateGuide(spot){

    const response = await fetch(

        "https://ここにCloudflare WorkerのURL",

        {

            method:"POST",

            headers:{
                "Content-Type":"application/json"
            },

            body:JSON.stringify({

spot:{

    name:spot.name,

    catchCopy:
        spot.catchCopy,

    topReason:
        spot.topReason,

    highlightPoints:
        spot.highlightPoints,

    recommendFood:
        spot.recommendFood,

    recommendHistory:
        spot.recommendHistory,

    recommendRelax:
        spot.recommendRelax,

    recommendActivity:
        spot.recommendActivity,

    latestTopics:
        spot.latestTopics,

    officialUrl:
        spot.officialUrl,

    bestSeason:
        spot.bestSeason,

    tags:
        spot.tags,

    userType:
        selectedUserType

}
            })

        }

    );

    const data = await response.json();

    return data.guide;

}

// =========================
// 利用ログ開始
// =========================

async function startUsageLog() {

const { data: authData } =
    await supabaseClient.auth.getSession();

console.log(
    "Supabase session:",
    authData.session
);
console.log(
    "SUPABASE KEY:",
    SUPABASE_KEY.substring(0, 20)
);

    usageStartedAt = new Date();

    usageGuideCount = 0;
    usageGoCount = 0;

    try {

        const { data, error } = await supabaseClient
            .from("usage_logs")
            .insert({

                started_at: usageStartedAt.toISOString(),

                language: language,

                user_type: userType,

                start_lat: null,

                start_lng: null,

                go_count: 0,

                duration_seconds: 0,

                guide_count: 0

            })
            .select("id")
            .single();

        if (error) {

            console.error(
                "usage_logs開始記録エラー:",
                error
            );

            return;

        }

        usageLogId = data.id;

        console.log(
            "usage_logs開始:",
            usageLogId
        );

    } catch (e) {

        console.error(
            "usage_logs開始処理エラー:",
            e
        );

    }

}

// =========================
// 利用終了ログ
// =========================
async function endUsageLog() {

    // 利用ログが開始されていない場合
    if (!usageLogId || !usageStartedAt) {

        console.log(
            "終了ログ：usageLogIdがありません"
        );

        return;
    }

    // 終了時刻
    const endedAt = new Date();

    // 利用時間を秒で計算
    const durationSeconds =
        Math.floor(
            (endedAt - usageStartedAt) / 1000
        );

    console.log(
        "利用終了:",
        endedAt.toISOString()
    );

    console.log(
        "利用時間:",
        durationSeconds,
        "秒"
    );

    try {

        const { error } =
            await supabaseClient
                .from("usage_logs")
                .update({

                    ended_at:
                        endedAt.toISOString(),

                    duration_seconds:
                        durationSeconds

                })
                .eq(
                    "id",
                    usageLogId
                );

        if (error) {

            console.error(
                "usage_logs終了記録エラー:",
                error
            );

            return;
        }

        console.log(
            "usage_logs終了記録成功"
        );

        console.log(
            "終了時刻:",
            endedAt.toISOString()
        );

        console.log(
            "利用時間:",
            durationSeconds,
            "秒"
        );

        // 現在の利用ログを終了
        usageLogId = null;
        usageStartedAt = null;

    } catch (e) {

        console.error(
            "usage_logs終了処理エラー:",
            e
        );

    }
}

// =========================
// 最終操作時刻を更新
// =========================
function updateLastActivity() {

    // 利用ログが開始されていなければ何もしない
    if (!usageLogId) {
        return;
    }

    lastActivityAt = Date.now();

    console.log(
        "最終操作時刻を更新:",
        new Date(lastActivityAt).toLocaleTimeString()
    );
}

// =========================
// 無操作時間チェック
// =========================
async function checkInactivity() {

    // 利用ログがなければ終了
    if (!usageLogId) {
        return;
    }

    // 最終操作時刻がなければ終了
    if (!lastActivityAt) {
        return;
    }

    // Googleマップ移動中は終了しない
    if (guidePaused) {

        console.log(
            "Googleマップ移動中のため自動終了チェックを停止"
        );

        return;
    }

    const now = Date.now();

    const inactiveTime =
        now - lastActivityAt;

    console.log(
        "無操作時間:",
        Math.floor(inactiveTime / 1000),
        "秒"
    );

    // 15分以上操作がなければ終了
    if (
        inactiveTime >=
        INACTIVITY_LIMIT
    ) {

        console.log(
            "無操作時間超過。利用を自動終了します。"
        );

        await finishExploration();
    }
}

// =========================
// 自動終了監視開始
// =========================
function startInactivityMonitor() {

    // 既にタイマーがあれば停止
    if (inactivityTimer) {

        clearInterval(
            inactivityTimer
        );
    }

    // 30秒ごとにチェック
    inactivityTimer =
        setInterval(
            checkInactivity,
            30 * 1000
        );

    console.log(
        "自動終了監視を開始しました"
    );
}

// =========================
// 自動終了監視停止
// =========================
function stopInactivityMonitor() {

    if (inactivityTimer) {

        clearInterval(
            inactivityTimer
        );

        inactivityTimer = null;
    }

    lastActivityAt = null;

    console.log(
        "自動終了監視を停止しました"
    );
}

// =========================
// 探索終了処理
// =========================
async function finishExploration() {

    console.log(
        "探索終了処理を開始"
    );

    // 自動終了監視を停止
    stopInactivityMonitor();

    // 利用ログを終了
    await endUsageLog();

    // GPS監視を停止
    if (watchId !== null) {

        navigator.geolocation.clearWatch(
            watchId
        );

        watchId = null;

        console.log(
            "GPS監視を停止しました"
        );
    }

    // 探索状態をリセット
    guidePaused = true;

    guideActive = false;

    currentSpot = null;

    enterTime = null;

    // 画面を閉じる
    document
        .getElementById("guidePanel")
        .style.display = "none";

    document
        .getElementById("resumeScreen")
        .style.display = "none";

    document
        .getElementById("searchPanel")
        .style.display = "none";

    document.getElementById("nearbyExploreScreen").style.display = "none";

    // 開始画面へ戻り、ガイダンスの最初の段階を表示する。
    document
        .getElementById("startPanel")
        .style.display = "";

    showWizardStep(1);

    console.log(
        "探索を終了しました"
    );
}


// =========================
// guide_count 更新
// =========================
async function incrementGuideCount() {

    // 利用ログがまだ作られていなければ何もしない
    if (!usageLogId) {
        console.log("usageLogIdがありません");
        return;
    }

    usageGuideCount++;

    console.log(
        "guide_count更新:",
        usageGuideCount
    );

    const { error } = await supabaseClient
        .from("usage_logs")
        .update({
            guide_count: usageGuideCount
        })
        .eq("id", usageLogId);

    if (error) {

        console.error(
            "guide_count更新エラー:",
            error
        );

        return;
    }

    console.log(
        "guide_count保存成功:",
        usageGuideCount
    );
}

// =========================
// 利用ログ更新
// =========================

async function updateUsageLog() {

    if (usageLogId === null) {
        return;
    }

    const { error } = await supabaseClient
        .from("usage_logs")
        .update({

            go_count: usageGoCount,

            guide_count: usageGuideCount

        })
        .eq("id", usageLogId);

    if (error) {

        console.error(
            "usage_logs更新エラー:",
            error
        );

        return;
    }

    console.log(
        "usage_logs更新:",
        {
            guide_count:
                usageGuideCount,

            go_count:
                usageGoCount
        }
    );

}

// =========================
// 利用ログ終了
// =========================

async function endUsageLog() {

    if (
        usageLogId === null ||
        usageStartedAt === null
    ) {
        return;
    }

    const endedAt = new Date();

    const durationSeconds =
        Math.floor(
            (endedAt - usageStartedAt) / 1000
        );

    const { error } = await supabaseClient
        .from("usage_logs")
        .update({

            ended_at:
                endedAt.toISOString(),

            duration_seconds:
                durationSeconds,

            go_count:
                usageGoCount,

            guide_count:
                usageGuideCount

        })
        .eq("id", usageLogId);

    if (error) {

        console.error(
            "usage_logs終了記録エラー:",
            error
        );

        return;
    }

    console.log(
        "利用ログ終了:",
        {
            id: usageLogId,
            duration_seconds:
                durationSeconds,
            guide_count:
                usageGuideCount,
            go_count:
                usageGoCount
        }
    );

}

async function initialize() {

  loadSavedSpotIds();
  setStatus("スポット読込中...");

  spots = await loadSpots();

  console.log("spots=", spots);

  console.log(spots[0]);

  if (spots.length === 0) {
    setStatus("スポットがありません");
    return;
  }

  setStatus(`${spots.length}件読み込み完了`);

  if (document.getElementById("savedSpotsScreen").style.display === "block") {
    renderSavedSpots();
  }
  if (document.getElementById("spotMapScreen").style.display === "flex") {
    showSpotMap();
  }

}

async function createGuide(spot) {

  // =====================================
  // ① まず現在のguide-aiで日本語案内を作る
  // =====================================

  const response = await fetch(
    "https://fugibstqzkmzplqrpovn.supabase.co/functions/v1/guide-ai",
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        spot: spot,
        userType: userType
      })
    }
  );


  if (!response.ok) {

    throw new Error("AI呼び出し失敗");

  }


  const data = await response.json();


  let guideText = data.guide;


  // =====================================
  // ② 日本語なら、そのまま返す
  // =====================================

  if (language === "ja") {

    return guideText;

  }


  // =====================================
  // ③ 英語ならtranslate-aiへ送る
  // =====================================

  if (language === "en") {

    console.log("英語翻訳を開始します");


    const translateResponse = await fetch(

      "https://fugibstqzkmzplqrpovn.supabase.co/functions/v1/translate-ai",

      {

        method: "POST",

        headers: {

          "Content-Type":
            "application/json"

        },

        body: JSON.stringify({

          text: guideText

        })

      }

    );


    if (!translateResponse.ok) {

      console.error(
        "英語翻訳に失敗しました"
      );

      // 翻訳できなかった場合は
      // 日本語案内をそのまま返す
      return guideText;

    }


    const translateData =
      await translateResponse.json();


    console.log(
      "英訳結果:",
      translateData.text
    );


    return translateData.text;

  }


  // =====================================
  // ④ 想定外の場合
  // =====================================

  return guideText;

}

const notificationAudio =
    new Audio("notification.mp3");

function playNotification(){

    console.log("通知音を再生");

    notificationAudio.currentTime = 0;

    notificationAudio.play()
    .catch(err=>{

        console.log(err);

    });

}

async function sendQuestion(){

  const response = await fetch(

    "https://fugibstqzkmzplqrpovn.supabase.co/functions/v1/chat-ai-search-preview-20261228",

    {

      method:"POST",

      headers:{

        "Content-Type":"application/json",

        "Authorization":"Bearer " + SUPABASE_KEY

      },

      body:JSON.stringify({

      spot:currentSpot,

      history:chatHistory,

      userType: userType

      })

    }

  );

  if(!response.ok){

      throw new Error("チャット失敗");

  }

  const data = await response.json();

  return data;

}

// =========================
// あとで行く（端末内に保存）
// =========================
function loadSavedSpotIds() {
    try {
        const saved = JSON.parse(localStorage.getItem(SAVED_SPOTS_KEY) || "[]");
        savedSpotIds = new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch (e) {
        console.error("保存済みスポットの読み込みに失敗:", e);
        savedSpotIds = new Set();
    }
}

function persistSavedSpotIds() {
    try {
        localStorage.setItem(SAVED_SPOTS_KEY, JSON.stringify([...savedSpotIds]));
        return true;
    } catch (e) {
        console.error("保存済みスポットの保存に失敗:", e);
        alert("保存できませんでした。ブラウザの保存領域をご確認ください。");
        return false;
    }
}

function updateSaveButton() {
    const button = document.getElementById("saveSpotBtn");
    if (!button || !currentSpot) return;
    const saved = savedSpotIds.has(String(currentSpot.id));
    const autoMovingGuide = guideReturnScreen === "searchPanel" && guideMode === "moving";
    if (autoMovingGuide) {
        button.textContent = saved ? "★ 保存済み・次へ" : "☆ あとで行く・次へ";
    } else {
        button.textContent = saved ? "★ あとで行く済み（解除）" : "☆ あとで行く";
    }
    button.classList.toggle("saved", saved);
}



function toggleSavedSpot() {
    if (!currentSpot) return;
    updateLastActivity();
    const id = String(currentSpot.id);
    const wasSaved = savedSpotIds.has(id);
    const autoMovingGuide = guideReturnScreen === "searchPanel" && guideMode === "moving";

    if (autoMovingGuide) {
        // 自動案内中の「あとで」は保存を確定し、次の候補へ進む操作とする。
        if (!wasSaved) {
            savedSpotIds.add(id);
            if (!persistSavedSpotIds()) {
                savedSpotIds.delete(id);
                updateSaveButton();
                return;
            }
        }
        updateSaveButton();
        closeGuide();
        return;
    }

    if (wasSaved) savedSpotIds.delete(id);
    else savedSpotIds.add(id);

    if (!persistSavedSpotIds()) {
        if (wasSaved) savedSpotIds.add(id);
        else savedSpotIds.delete(id);
        updateSaveButton();
        return;
    }
    updateSaveButton();
    if (document.getElementById("savedSpotsScreen").style.display === "block") {
        renderSavedSpots();
    }
}



function renderSavedSpots() {
    const list = document.getElementById("savedSpotList");
    list.replaceChildren();
    const saved = spots.filter(spot => savedSpotIds.has(String(spot.id)));

    if (saved.length === 0) {
        const empty = document.createElement("p");
        empty.textContent = "まだ保存したスポットはありません。案内画面の「あとで行く」から保存できます。";
        list.appendChild(empty);
        return;
    }

    saved.forEach(spot => {
        const row = document.createElement("div");
        row.className = "savedSpotRow";

        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "savedSpotOpenBtn";
        openButton.textContent = "📍 " + spot.name + "　案内を見る";
        openButton.addEventListener("click", () => openSpotGuide(spot, "savedSpotsScreen"));

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "savedSpotRemoveBtn";
        removeButton.textContent = "保存を解除";
        removeButton.addEventListener("click", () => {
            savedSpotIds.delete(String(spot.id));
            if (persistSavedSpotIds()) renderSavedSpots();
        });

        row.append(openButton, removeButton);
        list.appendChild(row);
    });
}

function showSavedSpots() {
    document.getElementById("startPanel").style.display = "none";
    document.getElementById("spotMapScreen").style.display = "none";
    document.getElementById("savedSpotsScreen").style.display = "block";
    renderSavedSpots();
}

// =========================
// スポットマップ
// =========================
function hasValidCoordinates(spot) {
    return Number.isFinite(spot.lat) && Number.isFinite(spot.lng) &&
        spot.lat >= -90 && spot.lat <= 90 &&
        spot.lng >= -180 && spot.lng <= 180;
}

function createCurrentLocationIcon(headingDegrees = null) {
    const hasHeading = Number.isFinite(headingDegrees);
    const rotation = hasHeading ? headingDegrees : 0;
    return L.divIcon({
        className: "",
        html: `<div class="current-location-marker${hasHeading ? "" : " heading-unknown"}" style="transform: rotate(${rotation}deg)"><span></span></div>`,
        iconSize: [36, 40],
        iconAnchor: [18, 20]
    });
}

function updateSpotMapCurrentLocation(lat, lng, headingDegrees = null, follow = spotMapFollowCurrentLocation) {
    if (!spotMap || document.getElementById("spotMapScreen").style.display !== "flex") return;

    if (!currentLocationMarker) {
        currentLocationMarker = L.marker([lat, lng], {
            icon: createCurrentLocationIcon(headingDegrees),
            zIndexOffset: 1000,
            interactive: true
        }).addTo(spotMap);
    } else {
        currentLocationMarker.setLatLng([lat, lng]);
        currentLocationMarker.setIcon(createCurrentLocationIcon(headingDegrees));
    }

    currentLocationMarker.bindTooltip(
        Number.isFinite(headingDegrees) ? "現在地・進行方向" : "現在地（向きは未取得）"
    );

    if (follow) {
        spotMap.panTo([lat, lng], { animate: true, duration: 0.5 });
    }

    document.getElementById("spotMapStatus").textContent = spotMapFollowCurrentLocation
        ? `現在地を表示中（スポット ${spots.filter(hasValidCoordinates).length}件）`
        : `地図を手動表示中（スポット ${spots.filter(hasValidCoordinates).length}件）`;
}

function stopSpotMapWatch() {
    if (spotMapWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(spotMapWatchId);
        spotMapWatchId = null;
    }
}

function startSpotMapWatch() {
    stopSpotMapWatch();
    if (!navigator.geolocation) return;

    spotMapWatchId = navigator.geolocation.watchPosition(
        position => {
            if (document.getElementById("spotMapScreen").style.display !== "flex") return;
            const { latitude, longitude, heading } = position.coords;
            latestGpsPosition = { lat: latitude, lng: longitude };
            if (!spotMap) {
                renderSpotMap(latitude, longitude, true, heading);
            } else {
                updateSpotMapCurrentLocation(latitude, longitude, heading, spotMapFollowCurrentLocation);
            }
        },
        watchError => {
            console.warn("マップ表示中の現在地追跡に失敗:", watchError);
            document.getElementById("spotMapStatus").textContent =
                "現在地を更新できません。位置情報の設定をご確認ください。";
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
}

function renderSpotMap(centerLat, centerLng, hasCurrentLocation, headingDegrees = null) {
    const status = document.getElementById("spotMapStatus");
    if (!window.L) {
        status.textContent = "地図を読み込めませんでした。通信状態をご確認ください。";
        return;
    }

    if (!spotMap) {
        spotMap = L.map("spotMap", { maxZoom: 20 });
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxNativeZoom: 19,
            maxZoom: 20,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        }).addTo(spotMap);
        spotMapMarkers = L.layerGroup().addTo(spotMap);
    }

    spotMapProgrammaticViewChange = true;
    spotMap.setView([centerLat, centerLng], 16, { animate: false });
    spotMapProgrammaticViewChange = false;
    spotMapFollowCurrentLocation = true;

    // ユーザーが地図を動かしたらGPS追従を解除する。
    // 現在地マーカーの更新は続け、地図の中心だけを固定する。
    if (!spotMapInteractionHandlersAttached) {
        spotMap.on("dragstart", () => {
            spotMapFollowCurrentLocation = false;
            document.getElementById("spotMapStatus").textContent =
                `地図を手動表示中（スポット ${spots.filter(hasValidCoordinates).length}件）`;
        });
        spotMap.on("zoomstart", () => {
            if (spotMapProgrammaticViewChange) return;
            spotMapFollowCurrentLocation = false;
            document.getElementById("spotMapStatus").textContent =
                `地図を手動表示中（スポット ${spots.filter(hasValidCoordinates).length}件）`;
        });
        spotMapInteractionHandlersAttached = true;
    }
    spotMap.invalidateSize();
    spotMapMarkers.clearLayers();

    if (currentLocationMarker) {
        spotMap.removeLayer(currentLocationMarker);
        currentLocationMarker = null;
    }

    if (hasCurrentLocation) {
        currentLocationMarker = L.marker([centerLat, centerLng], {
            icon: createCurrentLocationIcon(headingDegrees),
            zIndexOffset: 1000,
            interactive: true
        }).addTo(spotMap);
        currentLocationMarker.bindTooltip(
            Number.isFinite(headingDegrees) ? "現在地・進行方向" : "現在地（向きは未取得）"
        );
    }

    const validSpots = spots.filter(hasValidCoordinates);
    validSpots.forEach(spot => {
        const marker = L.marker([spot.lat, spot.lng]).addTo(spotMapMarkers);
        const popup = document.createElement("div");
        popup.textContent = spot.name;
        marker.bindPopup(popup);
        marker.bindTooltip(spot.name, {
            permanent: true,
            direction: "top",
            offset: [0, -18],
            opacity: 0.95,
            className: "spot-name-tooltip"
        });
        marker.on("click", () => openSpotGuide(spot, "spotMapScreen"));
    });

    status.textContent = hasCurrentLocation
        ? `現在地を中心に表示中（スポット ${validSpots.length}件）`
        : `現在地を取得できないため、スポットを中心に表示しています（${validSpots.length}件）`;
}

function returnSpotMapToCurrentLocation() {
    if (!spotMap || !navigator.geolocation) {
        document.getElementById("spotMapStatus").textContent =
            "現在地を取得できません。位置情報の設定をご確認ください。";
        return;
    }

    document.getElementById("spotMapStatus").textContent = "現在地を取得しています...";
    navigator.geolocation.getCurrentPosition(
        position => {
            if (document.getElementById("spotMapScreen").style.display !== "flex") return;
            const { latitude, longitude, heading } = position.coords;
            latestGpsPosition = { lat: latitude, lng: longitude };
            spotMapFollowCurrentLocation = true;
            spotMapProgrammaticViewChange = true;
            spotMap.setView([latitude, longitude], spotMap.getZoom(), { animate: false });
            spotMapProgrammaticViewChange = false;
            updateSpotMapCurrentLocation(latitude, longitude, heading, false);
            if (spotMapWatchId === null) startSpotMapWatch();
            document.getElementById("spotMapStatus").textContent =
                `現在地を表示中（スポット ${spots.filter(hasValidCoordinates).length}件）`;
        },
        locationError => {
            console.warn("現在地への移動に失敗:", locationError);
            document.getElementById("spotMapStatus").textContent =
                "現在地を取得できません。位置情報の設定をご確認ください。";
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
}

function showSpotMap() {
    spotMapFollowCurrentLocation = true;
    document.getElementById("startPanel").style.display = "none";
    document.getElementById("savedSpotsScreen").style.display = "none";
    document.getElementById("spotMapScreen").style.display = "flex";
    document.getElementById("spotMapStatus").textContent = "現在地を取得しています...";

    if (!navigator.geolocation) {
        const fallback = spots.find(hasValidCoordinates);
        if (fallback) renderSpotMap(fallback.lat, fallback.lng, false);
        else document.getElementById("spotMapStatus").textContent = "位置情報に対応していません。";
        return;
    }

    navigator.geolocation.getCurrentPosition(
        position => {
            if (document.getElementById("spotMapScreen").style.display !== "flex") return;
            latestGpsPosition = {
                lat: position.coords.latitude,
                lng: position.coords.longitude
            };
            renderSpotMap(
                position.coords.latitude,
                position.coords.longitude,
                true,
                position.coords.heading
            );
            startSpotMapWatch();
        },
        locationError => {
            console.warn("現在地を取得できません:", locationError);
            const fallback = spots.find(hasValidCoordinates);
            if (fallback) renderSpotMap(fallback.lat, fallback.lng, false);
            else document.getElementById("spotMapStatus").textContent =
                "現在地を取得できません。位置情報の利用を許可してください。";
            startSpotMapWatch();
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
}

// マップ・保存一覧から既存の案内画面を開く
async function openSpotGuide(spot, returnScreen) {
    guideReturnScreen = returnScreen;
    if (returnScreen === "spotMapScreen") stopSpotMapWatch();
    currentSpot = spot;
    guideActive = true;
    chatHistory = [];
    document.getElementById("chatHistory").replaceChildren();
    document.getElementById("startPanel").style.display = "none";
    document.getElementById("spotMapScreen").style.display = "none";
    document.getElementById("savedSpotsScreen").style.display = "none";
    document.getElementById("nearbyExploreScreen").style.display = "none";

    let guideText = "";
    try {
        guideText = await createGuide(spot);
    } catch (e) {
        console.error("スポット案内の生成に失敗:", e);
        guideText = "通信状態が不安定です。もう一度お試しください。";
    }
    currentGuideText = guideText;
    showGuidePanel(guideText, spot);
}

function resetSessionSpotState() {
    ignoredSpots.clear();
    visitedSpots.clear();
    shownSpots.clear();
    Object.keys(lastGuideTime).forEach(id => delete lastGuideTime[id]);
}

async function startNearbyExploration() {
    resetSessionSpotState();
    guidePaused = false;
    guideActive = false;
    currentSpot = null;
    enterTime = null;
    usageStartLocationRecorded = false;

    document.getElementById("startPanel").style.display = "none";
    document.getElementById("searchPanel").style.display = "none";
    document.getElementById("guidePanel").style.display = "none";
    document.getElementById("resumeScreen").style.display = "none";
    document.getElementById("spotMapScreen").style.display = "none";
    document.getElementById("savedSpotsScreen").style.display = "none";
    document.getElementById("nearbyExploreScreen").style.display = "flex";
    const nearbyTitle = document.querySelector("#nearbyExploreScreen h2");
    nearbyTitle.textContent = selectedTravelMode === "drive"
        ? "🚗 ドライブの寄り道先"
        : selectedTravelMode === "bicycle"
            ? "🚴 ポタリングの寄り道先"
            : "🗺 周辺の寄り道先";
    document.getElementById("nearbyExploreStatus").textContent = "現在地を取得しています...";

    await startUsageLog();
    updateLastActivity();
    startInactivityMonitor();
    searchNearbyExploration();
}

function searchNearbyExploration() {
    updateLastActivity();
    const status = document.getElementById("nearbyExploreStatus");
    status.textContent = "現在地を取得しています...";
    if (!navigator.geolocation) {
        status.textContent = "この端末では位置情報を利用できません。";
        return;
    }

    navigator.geolocation.getCurrentPosition(
        position => {
            const lat = position.coords.latitude;
            const lng = position.coords.longitude;
            if (usageLogId !== null && usageStartedAt !== null) setUsageStartLocation(lat, lng);
            renderNearbyExploration(lat, lng);
        },
        error => {
            console.warn("周辺探索の位置情報を取得できません:", error);
            status.textContent = "現在地を取得できませんでした。位置情報の利用を許可して、もう一度お試しください。";
            document.getElementById("nearbyExploreList").replaceChildren();
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
}

function renderNearbyExploration(currentLat, currentLng) {
    const radius = TRAVEL_MODES[selectedTravelMode].triggerDistance;
    const status = document.getElementById("nearbyExploreStatus");

    nearbyExploreItems = spots
        .filter(hasValidCoordinates)
        .map(spot => ({
            spot,
            distance: getDistance(currentLat, currentLng, spot.lat, spot.lng)
        }))
        .filter(item => item.distance <= radius)
        .sort((a, b) => a.distance - b.distance);

    nearbyExploreIndex = 0;
    status.textContent = nearbyExploreItems.length
        ? "現在地から" + radius.toLocaleString() + "m以内のスポット " + nearbyExploreItems.length + "件です。検索時点の現在地を基準に近い順で並んでいます。横にスワイプして選べます。"
        : "現在地から" + radius.toLocaleString() + "m以内に案内できるスポットはありません。";

    renderNearbyExploreCards();
}

function renderNearbyExploreCards() {
    const list = document.getElementById("nearbyExploreList");
    list.replaceChildren();

    const total = nearbyExploreItems.length;
    if (!total) return;

    const pager = document.createElement("div");
    pager.className = "nearbySpotPager";
    pager.setAttribute("aria-live", "polite");
    pager.textContent = "1 / " + total + "件";
    list.appendChild(pager);

    const carousel = document.createElement("div");
    carousel.className = "nearbySpotCarousel";
    carousel.setAttribute("aria-label", "近い順のスポット一覧");
    list.appendChild(carousel);

    nearbyExploreItems.forEach((item, index) => {
        const spot = item.spot;
        const card = document.createElement("article");
        card.className = "nearbySpotCard";
        card.dataset.index = String(index);

        if (spot.imageUrl) {
            const image = document.createElement("img");
            image.className = "nearbySpotImage";
            image.src = spot.imageUrl;
            image.alt = spot.name + "の写真";
            image.loading = "lazy";
            image.onerror = () => image.remove();
            card.appendChild(image);

            const credit = spot.imageMetadata?.attribution || spot.imageMetadata?.credit || "";
            if (credit && credit !== "表示不要") {
                const attribution = document.createElement("p");
                attribution.className = "nearbySpotImageAttribution";
                attribution.textContent = credit;
                const addCreditLink = (label, url) => {
                    if (!url || !/^https:\/\//i.test(url)) return;
                    const link = document.createElement("a");
                    link.href = url;
                    link.textContent = label;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    attribution.append(document.createTextNode(" · "), link);
                };
                addCreditLink("出典", spot.imageMetadata?.source_page_url);
                addCreditLink("ライセンス", spot.imageMetadata?.license_url);
                card.appendChild(attribution);
            }
        }

        const title = document.createElement("h3");
        title.textContent = spot.name;
        card.appendChild(title);

        const distanceText = document.createElement("p");
        distanceText.className = "nearbySpotDistance";
        distanceText.textContent = "現在地から約" + Math.round(item.distance) + "m";
        card.appendChild(distanceText);

        const description = spot.catchCopy || spot.topReason || "";
        if (description) {
            const summary = document.createElement("p");
            summary.className = "nearbySpotSummary";
            summary.textContent = description;
            card.appendChild(summary);
        }

        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "nearbySpotOpenBtn";
        openButton.textContent = "詳しく見る";
        openButton.addEventListener("click", () => openSpotGuide(spot, "nearbyExploreScreen"));
        card.appendChild(openButton);

        carousel.appendChild(card);
    });

    // スクロール中も、中央に最も近いカードの番号を表示する。
    carousel.addEventListener("scroll", () => {
        const carouselRect = carousel.getBoundingClientRect();
        const viewportCenter = carouselRect.left + carousel.clientWidth / 2;
        let closestIndex = 0;
        let closestDistance = Infinity;

        Array.from(carousel.children).forEach((card, index) => {
            const cardRect = card.getBoundingClientRect();
            const cardCenter = cardRect.left + cardRect.width / 2;
            const distance = Math.abs(cardCenter - viewportCenter);
            if (distance < closestDistance) {
                closestDistance = distance;
                closestIndex = index;
            }
        });

        nearbyExploreIndex = closestIndex;
        pager.textContent = (closestIndex + 1) + " / " + total + "件";
    }, { passive: true });
}

document.getElementById("openSpotMapBtn").addEventListener("click", showSpotMap);
document.getElementById("refreshMapLocationBtn").addEventListener("click", returnSpotMapToCurrentLocation);
document.getElementById("closeSpotMapBtn").addEventListener("click", () => {
    stopSpotMapWatch();
    document.getElementById("spotMapScreen").style.display = "none";
    document.getElementById("startPanel").style.display = "flex";
});
document.getElementById("openSavedSpotsBtn").addEventListener("click", showSavedSpots);
document.getElementById("refreshNearbyExploreBtn").addEventListener("click", searchNearbyExploration);
document.getElementById("closeNearbyExploreBtn").addEventListener("click", finishExploration);
document.getElementById("closeSavedSpotsBtn").addEventListener("click", () => {
    document.getElementById("savedSpotsScreen").style.display = "none";
    document.getElementById("startPanel").style.display = "flex";
});
document.getElementById("saveSpotBtn").addEventListener("click", toggleSavedSpot);

initialize();

document
.getElementById("resumeBtn")
.addEventListener("click", function(){

    guidePaused = false;
    guideActive = false;
    currentSpot = null;
    enterTime = null;
    updateLastActivity();

    document.getElementById("resumeScreen").style.display = "none";
    document.getElementById("searchPanel").style.display = "none";
    document.getElementById("spotMapScreen").style.display = "none";
    document.getElementById("savedSpotsScreen").style.display = "none";

    if (navigationReturnScreen === "spotMapScreen") {
        document.getElementById("spotMapScreen").style.display = "flex";
        if (spotMap) setTimeout(() => spotMap.invalidateSize(), 100);
    } else if (navigationReturnScreen === "savedSpotsScreen") {
        document.getElementById("savedSpotsScreen").style.display = "block";
        renderSavedSpots();
    } else {
        document.getElementById("searchPanel").style.display = "block";
        document.getElementById("searchMessage").textContent = "おすすめスポットを探しています";
    }
});

// =========================
// ユーザータイプ選択
// =========================

document
.querySelectorAll(".typeBtn")
.forEach(btn=>{

    btn.addEventListener(

        "click",

        function(){

            document
            .querySelectorAll(".typeBtn")
            .forEach(

                b=>b.classList.remove("selected")

            );

            this.classList.add("selected");

            userType =
                this.dataset.type;

            updateLastActivity();

            console.log(userType);

        }

    );

});


window.addEventListener("focus", function () {

    console.log("アプリへ戻りました");

    // Googleマップから戻ってきても
    // 自動では探索を再開しない
    if (!guidePaused) {
        return;
    }

    console.log(
        "Googleマップから復帰しました。"
    );

    console.log(
        "「探索を再開」が押されるまで待機します。"
    );

});

document
.getElementById("toggleSpotBtn")
.addEventListener(

    "click",

    function(){

        const spotInfo =
            document.getElementById("spotInfo");

        const btn =
            document.getElementById("toggleSpotBtn");

        if(spotInfoOpen){

            spotInfo.style.display = "none";

            btn.textContent =
                `📍 ${currentSpot.name} ▼`;

        }else{

            spotInfo.style.display = "block";

            btn.textContent =
                `📍 ${currentSpot.name} ▲`;

        }

        spotInfoOpen = !spotInfoOpen;

    }

);

document
.getElementById("endExplorationBtn")
.addEventListener("click", finishExploration);

document
.getElementById("startGuideBtn")
.addEventListener(
    "click",

    async function(){

        console.log(
            "開始ボタンが押されました"
        );

        // =========================
        saveLastMenuSettings();

        // 周辺探索とドライブは開始時点の現在地から候補を取得し、
        // 距離の近い順に横スクロール一覧で表示する。
        if (guideMode === "explore" || guideMode === "drive") {
            await startNearbyExploration();
            return;
        }

        // 新しい探索を開始
        // =========================
        resetSessionSpotState();
        guidePaused = false;
        guideActive = false;
        currentSpot = null;
        enterTime = null;
        usageStartLocationRecorded = false;

        // 前回の探索終了時に非表示にした画面を初期化
        document.getElementById("startPanel").style.display = "none";
        document.getElementById("searchPanel").style.display = "block";
        document.getElementById("guidePanel").style.display = "none";
        document.getElementById("resumeScreen").style.display = "none";
        document.getElementById("spotMapScreen").style.display = "none";
        document.getElementById("savedSpotsScreen").style.display = "none";
        document.getElementById("nearbyExploreScreen").style.display = "none";
        document.getElementById("searchMessage").textContent = "おすすめスポットを探しています";

        // 利用ログ開始
        await startUsageLog();

        // 最初の操作時刻
        updateLastActivity();

        // 自動終了監視開始
        startInactivityMonitor();

        const audio =
            new Audio("notification.mp3");

        try{

            await audio.play();

            console.log(
                "通知音の再生成功"
            );

            setTimeout(() => {

                audio.pause();

                audio.currentTime = 0;

            },2000);

        }catch(e){

            console.error(
                "通知音エラー",
                e
            );

        }

        document
            .getElementById("startPanel")
            .style.display = "none";

        startWatch();

    }
);

document
.getElementById("sendBtn")
.addEventListener(

"click",

async function(){

    const question =

        document
        .getElementById("question")
        .value;

    if(question===""){

        return;

    }

    updateLastActivity();

    chatHistory.push({

        role:"user",

        text:question

    });

    //案内文折りたたみ処理
    const content =
        document.getElementById("spotInfo");

    content.style.display="none";

    document
    .getElementById("toggleSpotBtn")
    .textContent =
    `📍 ${currentSpot.name} ▼`;

    spotInfoOpen=false;

    const chatResult =
        await sendQuestion(question);
    const answer = chatResult.answer || "回答を生成できませんでした。";

    chatHistory.push({

        role:"assistant",

        text:answer

    });

    // 履歴は最大20件（user + assistantで1往復2件）
    while(chatHistory.length > 20){

        chatHistory.shift();

    }
    

const historyDiv =
    document.getElementById("chatHistory");

const userMessage = document.createElement("div");
userMessage.className = "userMessage";
userMessage.textContent = "👤 " + question;
historyDiv.appendChild(userMessage);

const aiMessage = document.createElement("div");
aiMessage.className = "aiMessage";
const answerText = document.createElement("div");
answerText.textContent = "🤖 " + answer;
aiMessage.appendChild(answerText);

const sources = Array.isArray(chatResult.sources) ? chatResult.sources : [];
if (sources.length) {
    const sourceBox = document.createElement("div");
    sourceBox.className = "aiSources";
    const sourceTitle = document.createElement("strong");
    sourceTitle.textContent = "参考にした情報";
    sourceBox.appendChild(sourceTitle);
    const sourceList = document.createElement("ul");
    sources.forEach(source => {
        if (!source || typeof source.uri !== "string" ||
            !(source.uri.startsWith("https://") || source.uri.startsWith("http://"))) return;
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = source.uri;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = source.title || source.uri;
        item.appendChild(link);
        sourceList.appendChild(item);
    });
    if (sourceList.children.length) {
        sourceBox.appendChild(sourceList);
        aiMessage.appendChild(sourceBox);
    }
}

if (typeof chatResult.searchEntryPointHtml === "string" &&
    chatResult.searchEntryPointHtml.trim()) {
    const searchSuggestions = document.createElement("div");
    searchSuggestions.className = "googleSearchSuggestions";
    searchSuggestions.innerHTML = chatResult.searchEntryPointHtml;
    aiMessage.appendChild(searchSuggestions);
}

historyDiv.appendChild(aiMessage);

const history =
    document.getElementById("chatHistory");

history.lastElementChild?.scrollIntoView({

    behavior:"smooth",

    block:"end"

});


document
.getElementById("question")
.value = "";

// 一番下までスクロール
window.scrollTo({

    top: document.body.scrollHeight,

    behavior: "smooth"

});


});

document
.getElementById("toggleDebugBtn")
.addEventListener("click",function(){

    const panel =
        document.getElementById("debugPanel");

    if(panel.style.display==="block"){

        panel.style.display="none";

        this.textContent="⚙";

    }
    else{

        panel.style.display="block";

        this.textContent="❌ 閉じる";

    }

});

// ===============================
// 言語選択
// ===============================

document.getElementById("languageToggleBtn").addEventListener("click", function () {
    const selector = document.getElementById("languageSelect");
    const isOpen = selector.style.display !== "none";
    selector.style.display = isOpen ? "none" : "flex";
    this.setAttribute("aria-expanded", String(!isOpen));
});

document
.getElementById("japaneseBtn")
.addEventListener("click", function () {

    language = "ja";

    updateLastActivity();

    document
        .getElementById("japaneseBtn")
        .classList.add("selected");

    document
        .getElementById("englishBtn")
        .classList.remove("selected");

    document.getElementById("languageSelect").style.display = "none";
    document.getElementById("languageToggleBtn").setAttribute("aria-expanded", "false");
    console.log("言語：日本語");

});


document
.getElementById("englishBtn")
.addEventListener("click", function () {

    language = "en";

    updateLastActivity();

    document
        .getElementById("englishBtn")
        .classList.add("selected");

    document
        .getElementById("japaneseBtn")
        .classList.remove("selected");

    document.getElementById("languageSelect").style.display = "none";
    document.getElementById("languageToggleBtn").setAttribute("aria-expanded", "false");
    console.log("言語：English");

});

window.addEventListener(
    "pagehide",
    function () {

        endUsageLog();

    }
);
