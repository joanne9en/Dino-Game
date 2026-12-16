# Dino-Game · Pi-Motion Arcade

從遊戲大廳可進入拳擊單人對練、恐龍單人跑酷或本機雙人競賽，也能用 4 位數邀請碼開房與朋友線上對戰，並可開啟七種體感動作測試與樹莓派監控。設定暱稱後即可累積戰績、查詢排行榜。

> **NCNU Linux 系統管理（LSA）期末專題（5 人小組）**  
> 以 **Raspberry Pi 3 Model B（Debian 13）** 搭配 **Tailscale Zero-Trust** 打造的跨網段像素風雙人體感對戰街機平台——玩家透過 Tailscale 連線，使用瀏覽器遊玩，無需額外購買硬體。

---

## 專案在做什麼？

**Pi-Motion Arcade** 是一個自架在樹莓派 3B 上的輕量級多人體感遊戲平台，規劃兩款支援 **2 人即時連線對戰** 的像素風網頁體感遊戲。

1. **遊戲 A — 像素風第一人稱體感拳擊（主打款）**
   * **畫我的臉**：開局前選擇自己的角色並畫臉。自己的血條旁顯示暱稱與頭像，線上對手會在擂台看到你的角色。單人陪練的 CPU 使用獨立表情。
   * **4 大核心動作**：左拳（`PUNCH_L`）、右拳（`PUNCH_R`）、雙手格擋（`GUARD`，成功時免傷）、左右傾身閃避（`LEAN_L` / `LEAN_R`）。
   * **拳擊取景**：讓雙肩與雙手腕入鏡。雙手腕低於各自肩膀時待機，單手腕抬過同側肩膀就出拳，降回肩膀下方即收拳。左右拳共用 0.5 秒冷卻，持續舉手不會連打。雙手腕都高於肩膀時格擋。
   * **格擋**：雙手腕抬過肩膀時每秒消耗 8 點體力，每擋一拳再扣 30 點體力，不扣血。體力耗盡時自動解除格擋，請放下手再重新舉起。
   * 樹莓派作為中立權威伺服器統一計算血量、體力與勝負，確保雙人對戰公平。
2. **遊戲 B — 像素風雙人恐龍大逃殺（Dino Battle Royale）**
   * 樹莓派開局派發統一障礙物隨機種子（Seed），2 位玩家並排奔跑在相同的像素風沙漠賽道上，最後存活者獲勝。
   * 鎖定 **跳躍（`JUMP`）與蹲下（`DUCK`）** 兩個高穩定動作，搭配本地 0 延遲起跳、寬容碰撞箱與起跳緩衝，解決體感延遲痛點。

---

## 為什麼需要樹莓派？（核心架構與 Linux 亮點）

Raspberry Pi 3B 僅有 **904 MB RAM**，直接在本機跑 AI 姿態辨識與遊戲畫面渲染效能不足。因此本專案採用 **「算力分離 + Tailscale Zero-Trust」** 架構：

* **瀏覽器端（玩家筆電）**：執行開源的 MediaPipe `PoseLandmarker Full`（30 FPS 體感偵測）與遊戲畫面渲染，只透過 WebSocket 傳送輕量 JSON 動作事件。
* **樹莓派 3B 端（獨立常駐伺服器）**：
  * **中立權威主機**：統一處理房間同步、血量／勝負裁判、恐龍 Seed 派發與 `SQLite` 排行榜持久化，不依賴任何一位玩家的筆電開機。
  * **Zero-Trust 零開埠安全連線**：透過 `tailscale serve` 自動配發合法 HTTPS / WSS 憑證（滿足瀏覽器 `getUserMedia` 開啟鏡頭的強制 HTTPS 限制），並以 Tailscale ACL 隔離玩家（僅 443）與管理員（SSH 22）。
  * **Docker Compose 多容器編排（Nginx + FastAPI）與故障自癒**：以極輕量 `nginx:alpine` 負責前端動靜分離、Gzip 壓縮、WebSocket 反向代理與限流；後端 `python:3.13-slim` 容器僅走 Docker 內網，並透過 `restart: always` 與 `mem_limit: 256m` 達成資源隔離與崩潰自動重啟。
  * **ARM 邊緣即時監控**：後端直接讀取 `/sys`、`/proc` 與 `vcgencmd`，於網頁即時顯示樹莓派溫度、RAM 使用率與連線狀態（實測高頻運作下僅約 47°C、RAM ~225 MB）。

```mermaid
flowchart LR
    subgraph P1["玩家 1（筆電瀏覽器 + 鏡頭）"]
        MP1["MediaPipe Pose (30 FPS)"] --> GAME1["像素風遊戲畫面 + 手繪臉部"]
    end

    subgraph P2["玩家 2（異地筆電瀏覽器 + 鏡頭）"]
        MP2["MediaPipe Pose (30 FPS)"] --> GAME2["像素風遊戲畫面 + 手繪臉部"]
    end

    subgraph TS["Tailscale Mesh VPN (Zero-Trust)"]
        HTTPS["tailscale serve (自動 HTTPS/WSS + ACL)"]
    end

    subgraph PI["Raspberry Pi 3B (Debian 13 — Docker Compose)"]
        NGINX["Nginx 容器 (nginx:alpine / 動靜分離 / 反向代理 / 限流)"]
        API["FastAPI 容器 (python:3.13-slim / WebSocket / restart: always)"]
        DB["SQLite Volume (排行榜 / 戰績)"]
        MON["Linux ARM 監控 (/api/health)"]
    end

    GAME1 <-->|"WSS 動作事件 & 貼圖"| HTTPS
    GAME2 <-->|"WSS 動作事件 & 貼圖"| HTTPS
    HTTPS <-->|"反向代理至本機 Nginx"| NGINX
    NGINX <-->|"Docker 內網 /api & /ws"| API
    API <--> DB
    API --> MON
```

---

## 硬體與環境需求（零額外採購）

* **伺服器**：Raspberry Pi 3 Model B（Debian 13 `aarch64`、Docker + Docker Compose、Tailscale）
* **玩家端**：任意筆電（含內建鏡頭或外接 USB 鏡頭）＋ 現代瀏覽器（Chrome / Edge）
* **無需外接螢幕、無需任何 GPIO 電子零件**

---

## 如何開始（開發與執行方式）

### 1. 本機快速啟動（開發前端或測試體感）

```bash
# 複製專案
git clone https://github.com/joanne9en/Dino-Game.git
cd Dino-Game

# 建立虛擬環境並安裝後端套件
python -m venv .venv

# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
# Linux / macOS
# source .venv/bin/activate

pip install -r backend/requirements.txt

# 啟動 FastAPI 伺服器
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

啟動後打開瀏覽器前往 `http://localhost:8000/`。使用鍵盤即可遊玩，體感模式需允許攝影機並連網載入 MediaPipe。

#### 排行榜與我的戰績

在大廳設定公開暱稱。瀏覽器會為這個網站保存一組隨機身分，改名會保留戰績，同名玩家各自計算。換瀏覽器、網址或連接埠，以及清除網站資料，都可能失去原身分。測雙人時可用一般視窗和無痕視窗分別取名。兩個一般分頁會共用身分。

* 拳擊選單的「畫我的臉」可將最新的手繪臉、角色與陪練對手存入 SQLite，改名後仍保留。訪客的畫作只存在瀏覽器。若有舊版畫作，可按「載入舊畫作」預覽，再按「儲存我的角色」套用。
* 線上雙方需有不同的已登記身分，對局正常結束才記錄。訪客、拳擊單人對練及恐龍本機雙人不計榜。
* 拳擊按勝 3、平 1、敗 0 累計積分。同分先比勝場，再比總場次較少者。
* 恐龍單人與線上分榜，各有最長生存和最高分兩種排名，每人每榜只取最佳一局。線上勝負先比存活時間，再比累計金幣。復活花掉的金幣仍計入累計收集量。伺服器依瀏覽器回報的時間、金幣與獎勵計分，未逐幀驗證跑酷過程。
* 排行榜顯示前 50 名。我的戰績每頁 20 場，可查詢對手、勝負及個人統計。兩款遊戲的榜單與戰績都顯示玩家最新儲存的拳擊頭像，未畫臉時使用預設角色。換頭像後，舊戰績也會顯示新圖。

本機啟動時自動建立 `data/arcade.db`，可用環境變數 `ARCADE_DB` 指定其他檔案。容器預設使用既有資料卷內的 `/app/data/arcade.db`。執行 `python -m unittest discover -s tests` 會在本機建立臨時資料庫和測試服務，不會把成績寫進遊戲資料庫。

| 頁面 | 目前可用功能 |
| --- | --- |
| `/boxing.html` | A、D 出拳，按住 S 格擋，Esc 暫停。選「畫我的臉」自訂角色，主選單右側會顯示自己的拳手。開始對戰後切換為 CPU 或線上對手。可在體感設定校準，或以 4 位數邀請碼建立或加入線上房間。 |
| `/arcade/records.html` | 排行榜和我的戰績。拳擊線上、恐龍單人與恐龍線上分開統計。 |
| `/js/dino/index.html` | P1 用 ↑、↓ 跳躍及蹲下，也可用鏡頭。P2 用 W、S。Esc 暫停或繼續。「建立房間／加入房間」線上對戰：兩人都按「我準備好了」才倒數，同一個種子產生相同賽道，畫面上下分割，金框是自己。雙人以存活時間（取到 0.1 秒）決勝，同時出局比金幣，再相同即平手。落地前 150 毫秒內可預先輸入跳躍。開跑滿 5 秒首次出現翼龍，按住蹲下閃避。道具碰觸即生效，滿 5 秒首次隨機出現，之後每 5～10 秒出現一次，雙人各自抽取。每人每局可花 52 枚金幣復活一次，出局後 5 秒內點按鈕或按 R（本機 P2 按 F），復活後無敵 2 秒，等待時間不計分。已獲得的分數與累計收集數保留。可在遊戲下方展開道具圖鑑。雙倍金幣只加倍分數，平手仍比較實際枚數。 |
| `/motion.html` | 鏡頭切換、七動作測試、WebSocket 延遲及系統監控。 |

使用 Node.js 22.4 以上版本執行 `node --test tests/*.test.mjs`。另在服務啟動後執行 `node tests/smoke.mjs http://127.0.0.1:8000`，檢查大廳、遊戲資源、API 與 WebSocket。

### 2. 部署到 Raspberry Pi 3B（Docker Compose + Nginx + Tailscale HTTPS）

**Docker Compose 部署（已在 Pi 3B 驗證 HTTP、WebSocket 與後端自動重啟）**

若建置時 Docker 顯示 `No memory limit support`，主機會忽略 Compose 中的 256 MB 限制。可用 `docker info` 檢查主機支援狀態。

先在專案根目錄確認 Docker Engine 與 Compose 可用，並確認 8000 埠沒有其他 PoC 程序使用。兩種啟動方式擇一即可。測試本機 HTTP 時可以先略過 Tailscale Serve。

```bash
docker version
docker compose version
docker compose config --quiet
# 於樹莓派啟動 Nginx（監聽本機 127.0.0.1:8000）與 FastAPI 容器
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8000/api/health
```

**目前 PoC 階段直接啟動方式（免 Docker 快速測試）**：

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install --index-url https://pypi.org/simple -r backend/requirements.txt
uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

接著確認 Tailscale 後台已啟用 **MagicDNS** 與 **HTTPS Certificates**，於樹莓派執行：

```bash
# 由 Tailscale 自動配發 HTTPS/WSS 憑證並反向代理至本機 Nginx (8000)
sudo tailscale serve --bg 8000
```

完成後，已連線且有存取權限的玩家可透過 `https://<host>.<tailnet>.ts.net/` 開啟遊戲大廳。

> **本機除錯替代方案**：若尚未開啟 Tailscale HTTPS，也可透過 SSH 本機埠轉發測試：
> ```bash
> ssh -N -L 127.0.0.1:8000:127.0.0.1:8000 pi@<pi-tailscale-ip>
> ```
> 再於本機瀏覽器開啟 `http://localhost:8000`。

---

## 專案目錄結構

```text
.
├── backend/
│   ├── main.py              # FastAPI 入口、WebSocket 路由、靜態檔託管與系統監控
│   ├── rooms.py             # 4 位數邀請碼雙人房間：拳擊伺服器判定、恐龍種子同步與結算
│   ├── records.py           # SQLite 排行榜與個人戰績
│   ├── sys_monitor.py       # （開發中）Pi 溫度、throttled、RAM 與連線監控模組
│   └── requirements.txt     # Python 相依套件
├── frontend/
│   ├── index.html           # 遊戲大廳
│   ├── arcade/              # 大廳樣式與遊戲畫面預覽
│   ├── motion.html          # 體感測試與監控
│   ├── boxing.html          # 拳擊對練與手繪臉畫板
│   ├── boxing/              # 拳擊程式及素材
│   └── js/
│       ├── pose_tracker.js  # 共用 MediaPipe 體感追蹤、3 秒校準與 7 動作判定
│       └── dino/            # 恐龍跑酷頁面、程式及字型
├── Dockerfile               # python:3.13-slim 後端映像檔
├── docker-compose.yml       # Nginx + FastAPI 與預留的 SQLite Volume
├── deploy/                  # nginx.conf 反向代理設定
├── tests/                   # Node.js 22.7+ 執行 node --test tests/pose_tracker.test.mjs
├── ARCHITECTURE.md          # 完整架構設計、差異化分析與通訊協定規格
└── README.md                # 本說明文件
```

---

## 5 人團隊分工

| 角色 | 負責範圍 |
| :--- | :--- |
| **成員 1（Linux 系統 & 網路）** | Pi 3B 網路穩定化排錯、`tailscale serve` HTTPS + ACL、Docker Compose 多容器部署（`nginx:alpine` + FastAPI 自癒 Demo）、ARM 監控 API、壓測腳本 |
| **成員 2（後端 & 資料庫）** | FastAPI + WebSocket 雙遊戲 2 人房間引擎（血量/防禦/臉部貼圖轉發、恐龍 Seed 同步）、SQLite 排行榜 |
| **成員 3（共用 AI 體感）** | `pose_tracker.js`（鏡頭切換、3 秒基準校準、7 動作判定邏輯與防誤觸調校、感應除錯 UI） |
| **成員 4（像素風拳擊前端）** | 第一人稱拳擊場景與動畫、玩家自繪臉部與角色預覽 |
| **成員 5（像素風恐龍前端 & UI）** | 側視雙人恐龍賽道、大廳入口、排行榜與樹莓派即時監控 UI |

---

## 目前進度與路線圖

- [x] Raspberry Pi 3B 實機健檢、Wi-Fi 省電模式永久關閉與區網低延遲調校
- [x] 架構定案與 PoC 骨架建置（FastAPI + ARM 監控 API + MediaPipe `PoseLandmarker Full`）
- [x] 算力分離實測驗證（Pi 3B 高頻運作僅 47.2°C、RAM 225 / 905 MB）
- [x] 驗證 B 完成，已用 v7 真人實測七種體感動作
- [x] 開通 Tailscale HTTPS Certificates 並驗證 `tailscale serve` 正式網址
- [x] 完成跳躍落地重設、出拳收手重設與防晃動調整
- [x] 整合遊戲大廳、拳擊對練與恐龍單人及本機雙人模式
- [x] 跨裝置雙人房間（4 位數邀請碼）、拳擊伺服器判定、恐龍同種子賽道
- [x] SQLite 排行榜與我的戰績（本機驗證）
- [ ] 整合版部署壓測

---

## 授權

本專案使用之 MediaPipe 模型（`PoseLandmarker Full`）為 Apache 2.0 開源授權，其餘程式碼供 NCNU Linux 課程專題使用與展示。
