# Dino-Game · Pi-Motion Arcade
 
國立暨南國際大學 Linux 系統管理期末專題。我們用一台 Raspberry Pi 3B 和玩家的筆電，架設了可跨網路對戰的像素風體感街機。玩家打開瀏覽器就能玩第一人稱拳擊與恐龍跑酷，也能用四位數邀請碼與朋友對戰，每間房最多 2 人。
 
> **🎮 公開遊玩網址（免裝 Tailscale，打開瀏覽器即玩）**：https://3group-pi.tail627855.ts.net:8443/
 
[系統架構](#architecture) · [體感辨識](#motion) · [雙人連線](#multiplayer) · [組員分工](#team) · [LSA 課程技術應用](#lsa) · [遊戲入口與玩法](#play) · [如何開始與復刻教學](#install) · [樹莓派部署](#deploy) · [後台程式與判定邏輯](#backend)
 
<a id="architecture"></a>
 
## 一、系統架構與部署方式
 
樹莓派執行 Debian 13，不接螢幕、鏡頭或 GPIO 零件。玩家各自用筆電的內建或 USB 鏡頭，瀏覽器負責姿態辨識與畫面繪製。樹莓派提供網頁、管理房間、同步對戰與保存戰績。只要樹莓派有電、網路與服務正常，管理者就能關掉自己的筆電。若該筆電同時提供熱點，關機會中斷樹莓派的網路。
 
```mermaid
flowchart TB
    subgraph Client["💻 玩家 A、B 的瀏覽器"]
        IN["鏡頭或鍵盤"]
        POSE["MediaPipe 體感辨識<br/>影像不上傳"]
        GAME["遊戲畫面與操作<br/>拳擊 · 恐龍"]
        IN -->|鏡頭| POSE
        POSE -->|動作| GAME
        IN -->|鍵盤| GAME
    end
 
    M["💻 管理者筆電<br/>系統狀態 · 體感測試"]
 
    subgraph PI["🍓 Raspberry Pi 3B ｜ Debian 13"]
        F["Tailscale Funnel<br/>公開入口 :8443"]
        S["Tailscale Serve<br/>私人入口 :443"]
 
        subgraph Docker["🐳 Docker 容器"]
            G["公開 Nginx :8081<br/>路徑白名單 · 限流"]
            N["主 Nginx :8000<br/>靜態網頁 · 反向代理"]
            API["FastAPI<br/>雙人房間 · 拳擊判定<br/>恐龍成績驗證 · 排行榜"]
            DB[("SQLite<br/>玩家 · 頭像 · 戰績")]
        end
 
        OS["Linux 系統資訊<br/>CPU 溫度 · 記憶體"]
    end
 
    GAME <-->|HTTPS / WSS| F
    M <-->|HTTPS / WSS| S
    F --> G
    G --> N
    S --> N
    N <-->|API / WebSocket| API
    API <--> DB
    API -.->|讀取| OS
 
    classDef user fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef node fill:#ffffff,stroke:#0284c7,color:#075985
    classDef data fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef ops fill:#f1f5f9,stroke:#64748b,color:#334155
    class IN,POSE,GAME,M user
    class F,S,G,N,API node
    class DB data
    class OS ops
    style Client fill:#fffbeb,stroke:#d97706,stroke-width:2px,color:#78350f
    style PI fill:#fff1f2,stroke:#be123c,stroke-width:3px,color:#881337
    style Docker fill:#e0f2fe,stroke:#0284c7,stroke-width:2px,color:#075985
```
 
### 為什麼設兩個入口？
 
我們希望同學點開網址就能玩，同時把系統監控留給管理者。兩個入口共用房間和資料庫，從不同入口進來的玩家也能加入同一場對戰。
 
- **公開遊戲**（<https://3group-pi.tail627855.ts.net:8443/>）透過 Tailscale Funnel（8443）連入，玩家免裝 Tailscale。獨立的 Nginx 代理只放行遊戲頁面、素材、玩家資料、戰績與對戰連線。
- **私人管理**（<https://3group-pi.tail627855.ts.net:443/>）透過 Tailscale Serve（443）連入。獲授權的裝置可直接進入主站，透過 `/api/health` 查看溫度、記憶體和房間統計，也能在體感測試頁量測 WebSocket 往返時間。
 
### 樹莓派如何維持服務？
 
我們用 [Docker Compose](docker-compose.yml) 管理主站的 Nginx 與 FastAPI 容器，將服務依賴、資源限制和重啟策略寫在同一份設定檔，方便重建環境。[公開代理](deploy/public.compose.yml) 另行部署。
 
| 元件 | 運作方式與選用理由 |
| --- | --- |
| Nginx | 直接提供網頁、圖片和程式檔，只將 API 與 WebSocket 請求轉給 Docker 內網的 FastAPI，讓後端專注處理遊戲邏輯。 |
| FastAPI | 兩款遊戲共用房間管理和戰績服務。API 容器的記憶體上限設為 256 MiB，讓主機保留資源給其他服務。 |
| Docker 健康檢查與重啟策略 | 每 30 秒檢查一次 API 的回應，供管理者判斷服務狀態。容器程序退出時，Docker 依 `restart: always` 重新啟動容器。 |
| SQLite | 將玩家資料、頭像和戰績存成檔案，省去維護另一套資料庫伺服器的工作。檔案放在持久化資料卷，更換容器後仍能沿用。進行中的房間只存在記憶體，重啟會中斷對戰。 |
 
### 如何讀取樹莓派的溫度與記憶體？
 
Linux 會把硬體與核心狀態以檔案的形式放在 `/sys` 和 `/proc`。後端用 Python 直接讀取這些檔案，不必安裝額外的監控套件，也不需要 root 權限。
 
| 項目 | 讀取來源 | 計算方式 |
| --- | --- | --- |
| CPU 溫度 | `/sys/class/thermal/thermal_zone0/temp` | 檔案內容的單位是千分之一度，除以 1000 得到攝氏溫度。例如 `48312` 代表 48.3°C。 |
| 記憶體總量 | `/proc/meminfo` 的 `MemTotal` | 單位是 KiB，除以 1024 換算成 MiB。 |
| 可用記憶體 | `/proc/meminfo` 的 `MemAvailable` | 換算方式相同。已用記憶體為總量減去可用量。 |
| 房間與玩家數 | FastAPI 程式的記憶體 | 統計目前開啟的房間和房內玩家，與 Linux 檔案無關。 |
 
讀取流程如下：
 
1. 管理者開啟體感測試頁 `/motion.html`，頁面每 3 秒請求一次 `/api/health`。
2. FastAPI 收到請求時才讀取上述檔案，整理成 JSON 回傳。平常不在背景持續讀取，也不保存歷史數據。
3. 某個檔案讀取失敗時，對應的數值回傳 `null`，其他資訊仍正常顯示。
 
FastAPI 在 Docker 容器內執行，因此 [docker-compose.yml](docker-compose.yml) 將主機的 `/sys/class/thermal` 以唯讀（`:ro`）方式掛載到容器，程式只能讀取溫度，無法修改。實作見 [backend/main.py](backend/main.py) 的 `read_pi_metrics()`。
 
也可以在樹莓派的終端機用指令核對：
 
```bash
cat /sys/class/thermal/thermal_zone0/temp
grep -E 'MemTotal|MemAvailable' /proc/meminfo
curl -s http://127.0.0.1:8000/api/health
```
 
<a id="motion"></a>
 
## 二、如何把身體動作變成遊戲操作
 
我們在瀏覽器執行 MediaPipe 的 `PoseLandmarker Full` 模型，從鏡頭畫面取得肩膀、手腕等人體關鍵點。模型提供位置，遊戲程式再依位置與時間的變化判斷動作。這樣做能讓樹莓派省下兩路影像推論的負擔，也讓攝影機影像留在各自的筆電。連線時交換的是操作事件、遊戲狀態和自繪角色等資料。
 
### 拳擊用手腕相對於肩膀的高度判斷動作
 
玩家先把雙手腕放在各自肩膀下方，保持 1 秒完成校準。遊戲逐幀比較手腕與同側肩膀的高度。單手抬過肩膀觸發對應的左拳或右拳，雙手都高於肩膀時優先判定格擋。以玩家自己的肩膀為基準，身體上下移動時，判斷線也會跟著移動。
 
為了讓一次抬手只打一拳，玩家必須先放下該手才能再次觸發，左右拳共用 0.5 秒冷卻。格擋時兩手都算已經抬過，因此只放下一隻手，仍舉著的另一隻手也不會意外出拳。
 
### 恐龍用肩膀的位移與速度判斷跳躍和蹲下
 
玩家先站穩 3 秒，讓程式記住平常的肩膀高度與肩寬。玩家距離鏡頭越遠，同樣的動作在畫面中的位移越小。我們把肩膀的垂直位移除以校準時的肩寬，讓不同玩家都能用自身比例判斷動作幅度。
 
起跳時，程式同時檢查上移幅度和速度，肩膀回落到接近基準高度後才允許下一次起跳。蹲下與起身則用兩個門檻。肩膀下降超過設定值才蹲下，回升到下降量小於該值的 72% 才站起。這段緩衝能減少玩家在臨界位置晃動時，角色反覆蹲下和站起的情況。
 
<a id="multiplayer"></a>
 
## 三、兩款遊戲如何同步對戰
 
玩家用 HTTPS 載入網頁，再透過加密的 WebSocket（WSS）與 FastAPI 保持雙向連線。房主建立房間，另一人輸入四位數邀請碼加入，每房最多兩人。保持連線的好處是雙方可以隨時送出操作，伺服器也能主動把結果送回兩台筆電。
 
| 設計問題 | 第一人稱拳擊 | 恐龍跑酷 |
| --- | --- | --- |
| 哪件事最重要？ | 雙方對同一拳的傷害判定一致。 | 玩家能即時起跳，雙方也遇到相同的障礙序列。 |
| 瀏覽器負責什麼？ | 送出出拳、格擋或解除格擋事件，依回傳狀態顯示血量與體力。 | 用同一個亂數種子產生障礙物，在本機計算跳躍、蹲下和碰撞。道具各自抽取。 |
| 樹莓派負責什麼？ | 模擬比賽，在命中時檢查格擋，計算血量、體力及勝負。 | 開局發送種子，轉送對手狀態。雙方出局後，先比存活時間，再比實際收集的金幣數。 |
| 這樣設計有什麼取捨？ | 兩邊共用一份判決，動作能否及時生效仍受網路影響。 | 起跳不用等待網路往返。樹莓派分段重播操作，核對碰撞和金幣，增加少量運算工作。 |
 
**舉個實際例子。** 甲抬起右手，乙同時舉起雙手。樹莓派在拳頭命中的時間點檢查乙的格擋狀態。如果格擋已生效，乙保留血量，另外消耗 30 點體力。如果沒擋到，乙扣 10 點血。兩台筆電都依照樹莓派回傳的結果更新畫面。
 
恐龍則利用相同的起始數字和同一套亂數演算法，讓兩端依序算出相同的障礙物。樹莓派只需在開局時傳送種子，省去逐一傳送障礙物的工作。玩家也可以在落地前 150 毫秒內先輸入下一次跳躍，讓連續起跳更容易掌握。
 
## 四、即時對戰遇到的困境
 
兩名組員透過不同網路成功連線對戰。試玩時，我們發現兩種情況特別容易出現卡頓。
 
- **多人同時連線時，對戰畫面更新變慢。** 每間房雖然只有兩名玩家，但所有房間共用一台樹莓派 3B。當多場比賽同時進行，樹莓派需要在相同時間內處理更多操作、計算對戰結果，並將狀態傳回各台筆電。
- **使用校園網路時，操作和畫面回饋之間有明顯延遲。** 以拳擊為例，玩家已經舉手格擋，但如果格擋訊息在對手的拳頭命中後才送達樹莓派，這一拳仍會扣血。恐龍跑酷的跳躍由本機處理，延遲主要影響畫面上對手的位置更新。
 
<a id="team"></a>
 
## 五、組員分工
 
| 組員 | 負責內容 |
| --- | --- |
| 薛正裕 | 系統架設規劃與整合 |
| 陳龍華 | 拳擊動作判斷設計與優化 |
| 陳奕愷 | 主題發想與拳擊遊戲優化 |
| 蔡端節 | UI 設計與兩人連線開發 |
| 楊喬恩 | 恐龍遊戲設計與製作 |
 
## 六、結論
 
我們用現有的樹莓派與筆電，完成兩款可跨網路對戰的體感遊戲。拳擊把命中判定集中在樹莓派，讓兩人看到一致的比賽結果。恐龍把跳躍與碰撞留在筆電，讓操作能立即反映在畫面上。這兩個例子讓我們學到，設計多人服務時，要先釐清哪些資料必須由雙方共享、哪些動作需要立刻回應，才能決定運算應該放在哪一端。
 
實作細節可查閱 [拳擊判定](frontend/js/boxing_motion.js)、[姿態追蹤](frontend/js/pose_tracker.js)、[恐龍跑酷](frontend/js/dino/js/game.js)、[雙人房間](backend/rooms.py) 與 [戰績儲存](backend/records.py)。通訊協定和維運流程見 [系統架構文件](ARCHITECTURE.md)。
 
<a id="lsa"></a>
 
## LSA（Linux 系統管理）課程技術應用
 
本專題將 **Linux 系統管理（LSA）** 課堂學到的容器編排、反向代理與網路隔離實際落地在 Raspberry Pi 3B 上：
 
| LSA 課程主題 | 本專題中的實際應用 | 對應檔案／實作 |
| --- | --- | --- |
| **Docker Compose 多容器與動靜分離** | 以 `nginx:alpine` 提供靜態資源並反向代理 `/api/`、`/ws/` 至 Docker 內網 `api:8000`；FastAPI 容器不直接對主機開埠，搭配 `healthcheck`、`restart: always` 故障自癒與 Docker Volume 持久化 SQLite 資料庫。 | [Dockerfile](Dockerfile)、[docker-compose.yml](docker-compose.yml)、[deploy/nginx.conf](deploy/nginx.conf) |
| **Nginx 反向代理、白名單與限流防護** | 額外架設獨立公開代理容器（8081），預設全部回 404，僅放行遊戲頁面、指定副檔名靜態檔、排行榜 API 與遊戲 WebSocket；設定全站 `limit_req`／`limit_conn` 限流、64 KiB 請求上限、跨站 WebSocket `Origin` 檢查（403）與 `X-Frame-Options`／`nosniff` 標頭。 | [deploy/public.nginx.conf](deploy/public.nginx.conf)、[deploy/public.compose.yml](deploy/public.compose.yml) |
| **Tailscale 零信任網路與 HTTPS/WSS** | 透過 `tailscale serve`（私人 443，供管理者看 `/api/health` 與體感監控）與 `tailscale funnel`（公開 8443，僅代理受限 Nginx）自動配發合法 HTTPS/WSS 憑證，解決瀏覽器取用攝影機（`getUserMedia`）強制 HTTPS 的限制，同時避免暴露管理介面。 | [ARCHITECTURE.md](ARCHITECTURE.md) |
 
---
 
<a id="play"></a>
 
## 選擇入口
 
| 入口 | 網址 | 適用情境 |
| --- | --- | --- |
| 公開遊戲 | https://3group-pi.tail627855.ts.net:8443/ | 不必安裝 Tailscale。可玩兩款遊戲、設定暱稱、畫頭像及查看排行榜與自己的戰績。 |
| 私人網站 | `https://<host>.<tailnet>.ts.net/` | 需要獲准連入該 Tailscale 網路。另提供體感測試頁、健康檢查與系統監控。 |
| 本機開發 | `http://localhost:8000/` | 在自己的電腦執行 FastAPI，預設使用本機資料庫。 |
 
向管理員取得實際網址。Pi 上的兩個入口共用房間和資料庫，但瀏覽器會按連接埠分開保存玩家身分。**要沿用原戰績，請使用同一個瀏覽器設定檔和同一個入口。** 從私人網址換到公開網址時，即使輸入同一暱稱，也可能建立新玩家。
 
## 遊戲玩法
 
1. **遊戲 A — 像素風第一人稱體感拳擊（主打款）**
   * **畫我的臉**：開局前選擇自己的角色並畫臉。自己的血條旁顯示暱稱與頭像，線上對手會在擂台看到你的角色。單人陪練的 CPU 使用獨立表情。
   * **拳擊取景**：讓雙肩與雙手腕入鏡。雙手腕低於各自肩膀時待機，單手腕抬過同側肩膀就出拳，降回肩膀下方即收拳。左右拳共用 0.5 秒冷卻，持續舉手不會連打。雙手腕都高於肩膀時格擋。
   * **格擋**：雙手腕抬過肩膀時每秒消耗 8 點體力，每擋一拳再扣 30 點體力，不扣血。體力耗盡時自動解除格擋，請放下手再重新舉起。
   * 線上對戰由樹莓派計算血量、體力與勝負。左右傾身僅在體感測試頁辨識，拳擊對戰不判定閃避。
2. **遊戲 B — 像素風雙人恐龍大逃殺（Dino Battle Royale）**
   * 線上雙方共用障礙物種子，各自抽取道具。玩家可跳躍、蹲下，並在符合條件時復活一次。線上勝負先比存活時間，再比實際收集的金幣數。總分另用於排行榜。
 
## 硬體與環境需求（零額外採購）
 
* **伺服器**：Raspberry Pi 3 Model B（Debian 13 `aarch64`、Docker + Docker Compose、Tailscale）
* **玩家端**：任意筆電（含內建鏡頭或外接 USB 鏡頭）＋ 現代瀏覽器（Chrome / Edge）
* **無需外接螢幕、無需任何 GPIO 電子零件**
 
---
 
<a id="install"></a>
 
## 如何開始（從零復刻與本機開發指南）
 
如果你想從零架設一套和我們一樣、**用瀏覽器跑 AI 體感＋樹莓派跑跨網對戰**的街機平台，可以照著以下步驟一步步完成。
 
### 0. 從零復刻路線總覽（5 步驟做出同樣的系統）
 
1. **準備環境**：一台開發電腦（Windows / macOS / Linux，安裝 Python 3.11+ 與現代瀏覽器）；若要上線多人跨網對戰，再準備一台 **Raspberry Pi 3B（或以上，Debian / Raspberry Pi OS 64-bit）** 並安裝 Docker、Docker Compose 與 Tailscale。
2. **先在本機把兩款遊戲跑起來**（見下方步驟 1）：`git clone` 後啟動 FastAPI，打開 `http://localhost:8000/` 就能用鍵盤或筆電鏡頭直接試玩、測試排行榜與 WebSocket 雙人開房（開一個一般視窗＋一個無痕視窗即可單機測雙人）。
3. **客製化你的遊戲內容與彩蛋**：
   - **角色與畫面**：拳擊素材在 `frontend/boxing/`（替換或新增像素 PNG/WebP 即可改角色與擂台），恐龍跑酷邏輯與道具特效在 `frontend/js/dino/js/game.js`。
   - **音效與背景音樂**：兩款遊戲的 8-bit 音效由純 Web Audio API 合成（[恐龍音效](frontend/js/dino/js/sfx.js)、[拳擊音效](frontend/boxing/sfx.js)），免額外音檔即可運作；若要在拳擊特別模式掛載自己的背景音樂，只要把 `.mp4` 音檔命名為 `goodmusic.mp4` 放到 `frontend/boxing/goodmusic.mp4`（已列於 `.gitignore`，不需上傳至公開 Repo）。
   - **體感門檻調校**：共用 MediaPipe 姿態追蹤在 [pose_tracker.js](frontend/js/pose_tracker.js)，拳擊出拳／格擋門檻在 [boxing_motion.js](frontend/js/boxing_motion.js)，開啟 `/motion.html` 可即時觀察 7 種動作觸發與 WebSocket 延遲。
4. **用 Docker Compose 上線到樹莓派**（見下方步驟 2）：在 Pi 啟用 cgroup memory、關閉 Wi-Fi 省電並啟動 `docker compose up -d --build`，將主站 Nginx 綁在 `127.0.0.1:8000`，SQLite 資料卷自動持久化於 `/app/data/arcade.db`。
5. **接上 Tailscale HTTPS 並隔離公開／私人入口**：
   - 私人管理入口（443）：`sudo tailscale serve --bg 8000`（僅授權裝置可看監控與體感測試頁）。
   - 公開遊戲入口（8443）：啟動 [deploy/public.compose.yml](deploy/public.compose.yml)（監聽 `127.0.0.1:8081`、套用 [public.nginx.conf](deploy/public.nginx.conf) 白名單與限流），再執行 `sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8081`，即可讓沒有裝 Tailscale 的朋友透過瀏覽器直接開啟攝影機跨網對戰。
   - 網路長駐穩定化：於樹莓派安裝 `deploy/wifi-recovery/install.sh` 啟用 `arcade-wifi.service`，防止熱點或 Wi-Fi 斷線後整機失聯。
 
### 1. 本機快速啟動（開發前端或測試體感）
 
下列範例使用 Windows PowerShell。Linux 或 macOS 可用 `python3` 建立虛擬環境，並將啟用指令換成 `source .venv/bin/activate`。
 
```powershell
# 複製專案
git clone https://github.com/joanne9en/Dino-Game.git
cd Dino-Game
 
# 建立虛擬環境並安裝後端套件
python -m venv .venv
 
# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
 
python -m pip install -r backend/requirements.txt
 
# 啟動 FastAPI 伺服器
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
 
啟動後打開瀏覽器前往 `http://localhost:8000/`。使用鍵盤即可遊玩，體感模式需允許攝影機並連網載入 MediaPipe。
 
#### 排行榜與我的戰績
 
在大廳設定公開暱稱。瀏覽器會為這個網站保存一組隨機身分，改名會保留戰績，同名玩家各自計算。換瀏覽器、網址或連接埠，以及清除網站資料，都可能失去原身分。測雙人時可用一般視窗和無痕視窗分別取名。兩個一般分頁會共用身分。
 
* 拳擊選單的「畫我的臉」可將最新的手繪臉、角色與陪練對手存入 SQLite，改名後仍保留。訪客的畫作只存在瀏覽器。若有舊版畫作，可按「載入舊畫作」預覽，再按「儲存我的角色」套用。
* 線上雙方需有不同的已登記身分，對局正常結束才記錄。訪客、拳擊單人對練及恐龍本機雙人不計榜。
* 拳擊按勝 3、平 1、敗 0 累計積分。同分先比勝場，再比總場次較少者。
* 恐龍單人與線上分榜，各有最長生存和最高分兩種排名，每人每榜只取最佳一局。線上勝負先比存活時間，再比累計金幣。復活花掉的金幣仍計入累計收集量。伺服器使用開局時發出的種子與玩家操作重算成績。單人計榜需要連線，同一身分另開新局會讓上一局失效。舊版分頁請重新整理再開局。
* 排行榜顯示前 50 名。我的戰績每頁 20 場，可查詢對手、勝負及個人統計。兩款遊戲的榜單與戰績都顯示玩家最新儲存的拳擊頭像，未畫臉時使用預設角色。換頭像後，舊戰績也會顯示新圖。
 
本機啟動時自動建立 `data/arcade.db`，可用環境變數 `ARCADE_DB` 指定其他檔案。容器預設使用既有資料卷內的 `/app/data/arcade.db`。
 
| 頁面 | 目前可用功能 |
| --- | --- |
| `/boxing.html` | A、D 出拳，按住 S 格擋，單人對練可按 Esc 暫停，頁首提供 **⛶ 全螢幕** 與 **音效 開/關** 切換（含揮拳、重擊、格擋、開賽鐘、K.O. 與勝負音效）。選「畫我的臉」自訂角色；啟用體感後於擂台下方常駐顯示**即時鏡頭與骨架監控列**（含動作提示與一鍵重新校準）。另提供 **⚡ 12/24 限定｜最強對決（五條悟 vs 兩面宿儺）** 特別單人模式（含入場動畫、黑閃、無量空處＋虛式茈、伏魔御廚子＋解與捌、簡易領域防禦），不影響正式排行榜。 |
| `/arcade/records.html` | 排行榜和我的戰績。拳擊線上、恐龍單人與恐龍線上分開統計。 |
| `/js/dino/index.html` | P1 用 ↑、↓ 跳躍及蹲下，也可用鏡頭。P2 用 W、S。頁首提供 **⛶ 全螢幕** 與 **音效 開/關**（8-bit 動態跑步 BGM 與完整動作／道具／破盾音效）。單人或本機雙人可按 Esc 暫停。「建立房間／加入房間」線上對戰以相同種子產生賽道，雙人以存活時間（0.1 秒）決勝，同時出局比金幣。限時道具附底部進度條與結束前 1.25 秒急促閃爍警告，護盾抵擋碰撞時觸發破盾碎裂爆散特效。每人每局可花 52 枚金幣復活一次（R／F），復活後無敵 2 秒。 |
| `/motion.html` | 僅本機與私人入口提供。鏡頭切換、七動作測試、WebSocket 延遲及系統監控。 |
 
<a id="deploy"></a>
 
### 2. 部署到 Raspberry Pi 3B（Docker Compose + Nginx + Tailscale HTTPS）
 
#### 既有 Pi 更新到 GitHub main
 
此流程適用於已採用 `compose-live`、`release-*` 目錄並備有 `~/pi-motion-arcade/deploy.sh` 的主機。一般 clone 後直接啟動的 Compose 專案請參考下方初次架設。既有主機可在 Pi 上執行以下指令。
 
```bash
~/pi-motion-arcade/deploy.sh --check
~/pi-motion-arcade/deploy.sh
```
 
第一行可選，只檢查版本、Compose 設定、網站和玩家連線。第二行會從 GitHub 取得最新 main。請在無人遊玩時執行，切換容器時網站會短暫中斷。若有房間玩家或體感連線，請等玩家離開再試。
 
腳本透過 Nginx 容器的 Compose 標籤找到目前的 `release-<提交雜湊>` 目錄，沿用 `compose-live` 專案和資料卷。線上版本未合入 main 時會停止。依變更顯示下列計畫：
 
| 計畫 | 操作 |
| --- | --- |
| `none` | 部署相關檔案未變，保留原服務 |
| `nginx` | 前端或 Nginx 設定更新，只重建 Nginx 容器 |
| `full` | 後端、Docker 建置或 Compose 設定更新，先建置 API 映像，再重建兩個容器 |
 
切換後會透過本機 8000 埠檢查 API 與遊戲檔案。失敗時會嘗試用舊目錄和備份映像恢復，資料卷不回復。舊版與映像會保留，請定期檢查磁碟空間。腳本不會自動更新自己、獨立的公開代理或 Wi-Fi 恢復服務。新增遊戲頁面、資源或 API 時，請同步檢查公開代理允許的路徑。
 
#### 初次架設
 
**Docker Compose 部署（已在 Pi 3B 驗證 HTTP、WebSocket 與後端自動重啟）**
 
若建置時 Docker 顯示 `No memory limit support`，主機會忽略 Compose 中的 256 MB 限制。可用 `docker info` 檢查主機支援狀態。
 
先在專案根目錄確認 Docker Engine 與 Compose 可用，並確認 8000 埠沒有其他程序使用。Docker 與直接啟動 FastAPI 擇一即可。測試本機 HTTP 時可以先略過 Tailscale Serve。
 
```bash
docker version
docker compose version
docker compose config --quiet
# 於樹莓派啟動 Nginx（監聽本機 127.0.0.1:8000）與 FastAPI 容器
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8000/api/health
```
 
**替代方式**（免 Docker，僅供開發測試）
 
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install --index-url https://pypi.org/simple -r backend/requirements.txt
uvicorn backend.main:app --host 127.0.0.1 --port 8000
```
 
接著確認 Tailscale 後台已啟用 **MagicDNS** 與 **HTTPS Certificates**，由管理者在樹莓派終端機執行以下指令。
 
```bash
# 由 Tailscale 自動配發 HTTPS/WSS 憑證並反向代理至本機 Nginx (8000)
sudo tailscale serve --bg 8000
```
 
此步驟只建立私人 443。公開 8443 另需獨立的受限代理。請勿將 Funnel 直接指到 8000，否則會一併公開測試與監控介面。主專案的 `docker-compose.yml` 不包含公開代理或 Wi-Fi 自動恢復服務。
 
> **本機除錯替代方案**：若尚未開啟 Tailscale HTTPS，也可透過 SSH 本機埠轉發測試：
> ```bash
> ssh -N -L 127.0.0.1:8000:127.0.0.1:8000 pi@<pi-tailscale-ip>
> ```
> 再於本機瀏覽器開啟 `http://localhost:8000`。
 
---
 
<a id="backend"></a>
 
## 後台程式架構與判定邏輯（程式碼檢視摘要）
 
為了確認後端實際運作與資料流向（避免 AI 產出程式碼出現邏輯漏洞或暗藏資料外傳），我們逐檔檢視了 `backend/` 下的 4 支 Python 程式。整個後端**沒有任何對外發送網路請求的程式碼**（未匯入 `requests`、`httpx`、`urllib` 等外連模組），所有對戰房間僅存在記憶體、戰績僅寫入樹莓派本機 SQLite，玩家瀏覽器 Token 亦經 SHA-256 雜湊後才儲存，不會將任何資訊回傳給第三方。
 
### 1. 後端 4 支核心程式職責
 
| 檔案 | 主要職責 | 提供的端點／核心函式 |
| --- | --- | --- |
| [backend/main.py](backend/main.py) | FastAPI 應用入口、啟動時初始化資料庫、讀取樹莓派硬體狀態，以及本機開發時的靜態檔託管。 | `GET /api/health`（呼叫 `read_pi_metrics()`）、`WS /ws/poc`（體感測試延遲量測與動作計數） |
| [backend/rooms.py](backend/rooms.py) | 管理四位數邀請碼雙人房間（上限 100 房、單筆訊息上限 24 KB），負責拳擊即時權威模擬與恐龍雙人狀態轉發／結算。 | `WS /ws/{game}`（`boxing` / `dino`）、`BoxingMatch`、`Room` |
| [backend/dino.py](backend/dino.py) | 恐龍跑酷的伺服器端決定性重播引擎，依開局種子與玩家操作序列重算存活時間、碰撞、金幣與道具，防止前端竄改分數。 | `Race.advance()`、`Race.step()`、`seeded()` |
| [backend/records.py](backend/records.py) | 管理 SQLite 資料庫（`players`、`boxers`、`results` 三張表）、Token SHA-256 身分驗證、手繪頭像存取與排行榜查詢。 | `PUT /api/player`、`GET/PUT /api/me/boxer`、`POST /api/dino/solo`、`GET /api/leaderboard`、`GET /api/me` |
 
### 2. 拳擊後端判定邏輯（`backend/rooms.py` — `BoxingMatch`）
 
線上拳擊由樹莓派以 **30 Hz（每 1/30 秒一個 tick）** 執行權威模擬，玩家端只送出 `PUNCH_L`、`PUNCH_R`、`GUARD`、`IDLE`：
 
- **出拳與冷卻**：非格擋、非力竭且體力 ≥ 10 時才能出拳；左右拳共用 `0.5 秒` 冷卻（`PUNCH_COOLDOWN`），每次出拳先扣 `10` 點體力，揮拳總長 `0.4 秒`（`PUNCH_DURATION`）。
- **命中瞬間判定**：在揮拳經過 `0.16 秒`（`IMPACT`）的時間點觸發 `hit()`。若對手當下處於 `guard = True`，則判定格擋成功（不扣血、額外扣 `30` 點體力 `BLOCK_COST`）；否則對手扣 `10` 點血量。
- **格擋與體力回復**：持續格擋每秒消耗 `8` 點體力，體力歸零會進入 `exhausted` 力竭狀態並強制解除格擋，直到收到 `IDLE`（放下雙手）才解除力竭。非出拳、非格擋且非格擋硬直期間，每秒回復 `15` 點體力（上限 100）。
- **勝負結算**：每局 `60 秒`（`ROUND_SECONDS`），時間歸零或任一方血量歸零即結束，由 `records.finish()` 比較雙方剩餘血量判定勝／敗／平手（勝 3 分、平 1 分、敗 0 分）。
 
### 3. 恐龍後端防竄改判定邏輯（`backend/dino.py` — `Race`）
 
恐龍跑酷為了讓起跳零延遲，畫面運算在瀏覽器執行，但**排行榜與雙人勝負不採信前端自報的分數**，而是由後端重播驗證：
 
- **種子簽發**：單人模式透過 `POST /api/dino/solo`（`{"action": "start"}`）簽發綁定身分的 `round_id`、賽道 `seed` 與道具 `drop_seed`；雙人模式由房間於開局時發送共用賽道 `seed` 與各自 `drop_seed`。前後端使用完全相同的 32-bit 亂數演算法 `seeded()`。
- **固定步長分段重播**：前後端固定每步 `10 毫秒`（`STEP = 0.01`），前端每 `1,000 步`（10 秒）送出一段操作紀錄，結束時送出末段。每筆操作壓縮為整數 `frame * 8 + flags`（bit 0 = 蹲下、bit 1 = 跳躍、bit 2 = 復活）。
- **合法性檢查與重算**：`Race.advance()` 會檢查影格編號連續性、不可超前伺服器經過時間（防加速外掛）、復活條件（未復活過、累積金幣 ≥ 52、在 5 秒復活視窗內，復活後給 2 秒無敵）與出局狀態。驗證通過後，由伺服器依重算結果計算總分 `ticks + (coins + bonus) × 10`（其中 `ticks = int(survival * 10)`）；雙人勝負先比 `ticks`，平手再比實際收集的 `coins`。
 
---
 
## 專案目錄結構
 
```text
.
├── backend/
│   ├── main.py              # FastAPI 入口、WebSocket 路由、靜態檔託管與系統監控
│   ├── rooms.py             # 4 位數邀請碼雙人房間：拳擊伺服器判定、恐龍種子同步與結算
│   ├── dino.py              # 恐龍操作重播、碰撞、道具與成績驗證
│   ├── records.py           # SQLite 排行榜與個人戰績
│   └── requirements.txt     # Python 相依套件
├── frontend/
│   ├── index.html           # 遊戲大廳
│   ├── arcade/              # 大廳、玩家身分、排行榜與我的戰績
│   ├── motion.html          # 體感測試與監控
│   ├── boxing.html          # 拳擊對練與手繪臉畫板
│   ├── boxing/              # 拳擊程式及素材
│   └── js/
│       ├── pose_tracker.js  # 共用 MediaPipe 體感追蹤、3 秒校準與 7 動作判定
│       └── dino/            # 恐龍跑酷頁面、程式及字型
├── Dockerfile               # python:3.13-slim 後端映像檔
├── docker-compose.yml       # Nginx + FastAPI 與 SQLite 持久化資料卷
├── deploy.sh                # 既有 Pi 版本檢查、部署與失敗回退
├── deploy/
│   ├── nginx.conf           # 主站靜態資源與反向代理
│   ├── public.compose.yml   # 獨立公開入口容器
│   ├── public.nginx.conf    # 公開路徑、方法與流量限制
│   └── wifi-recovery/       # Wi-Fi 恢復程式、systemd 單元及安裝腳本
├── ARCHITECTURE.md          # 架構、通訊協定與維運說明
└── README.md                # 本說明文件
```
 
---
 
[組員分工](#team) · [架構、通訊協定與維運細節](ARCHITECTURE.md)
 
## 授權
 
本專案使用之 MediaPipe 模型（`PoseLandmarker Full`）為 Apache 2.0 開源授權，其餘程式碼供 NCNU Linux 課程專題使用與展示。
 
 
 
