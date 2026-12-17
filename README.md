# Dino-Game · Pi-Motion Arcade

NCNU Linux 系統管理期末專題，5 人小組。Raspberry Pi 3B 提供遊戲大廳、雙人房間和戰績服務。玩家用瀏覽器即可玩拳擊對練、恐龍跑酷，或用 4 位數邀請碼連線對戰。每間房最多 2 人。

## 選擇入口

| 入口 | 網址範例 | 適用情境 |
| --- | --- | --- |
| 公開遊戲 | `https://<host>.<tailnet>.ts.net:8443/` | 不必安裝 Tailscale。可玩兩款遊戲、設定暱稱、畫頭像及查看排行榜與自己的戰績。 |
| 私人網站 | `https://<host>.<tailnet>.ts.net/` | 需要獲准連入該 Tailscale 網路。另提供體感測試頁、健康檢查與除錯工具。 |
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

## 樹莓派與玩家筆電的分工

- 玩家筆電執行 MediaPipe `PoseLandmarker Full`、處理鏡頭畫面並繪製遊戲。連線時交換動作、遊戲狀態及自繪貼圖，攝影機影像留在瀏覽器。
- Pi 獨立執行 Nginx、FastAPI 和 SQLite。只要 Pi 有電、能上網且服務正常，管理者的筆電可以關機。若該筆電同時提供熱點，關機會中斷 Pi 的網路。
- 私人入口可用 `/api/health` 查看溫度、記憶體及房間統計。體感測試頁另測 WebSocket 往返時間。更多細節見 [架構與通訊協定](ARCHITECTURE.md)。

```mermaid
flowchart LR
    A["有權限的 Tailscale 裝置"] -->|HTTPS / WSS| S["私人 Serve 443"]
    B["公開網路玩家"] -->|HTTPS / WSS| F["公開 Funnel 8443"]
    subgraph PI["Raspberry Pi 3B"]
        S --> N["主 Nginx · 127.0.0.1:8000"]
        F --> G["公開 Nginx · 127.0.0.1:8081"]
        G -->|僅允許遊戲相關路徑| N
        N -->|API / WebSocket| API["FastAPI · 雙人房間與結算"]
        API --> DB["SQLite · 玩家、頭像、戰績"]
    end
```

## 硬體與環境需求（零額外採購）

* **伺服器**：Raspberry Pi 3 Model B（Debian 13 `aarch64`、Docker + Docker Compose、Tailscale）
* **玩家端**：任意筆電（含內建鏡頭或外接 USB 鏡頭）＋ 現代瀏覽器（Chrome / Edge）
* **無需外接螢幕、無需任何 GPIO 電子零件**

---

## 如何開始（開發與執行方式）

### 1. 本機快速啟動（開發前端或測試體感）

下列範例使用 Windows PowerShell。Linux 或 macOS 可用 `python3` 建立虛擬環境，並將啟用指令換成 `source .venv/bin/activate`。若要執行 Python 測試，請使用 Python 3.11 以上版本。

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
* 恐龍單人與線上分榜，各有最長生存和最高分兩種排名，每人每榜只取最佳一局。線上勝負先比存活時間，再比累計金幣。復活花掉的金幣仍計入累計收集量。伺服器依瀏覽器回報的時間、金幣與獎勵計分，未逐幀驗證跑酷過程。
* 排行榜顯示前 50 名。我的戰績每頁 20 場，可查詢對手、勝負及個人統計。兩款遊戲的榜單與戰績都顯示玩家最新儲存的拳擊頭像，未畫臉時使用預設角色。換頭像後，舊戰績也會顯示新圖。

本機啟動時自動建立 `data/arcade.db`，可用環境變數 `ARCADE_DB` 指定其他檔案。容器預設使用既有資料卷內的 `/app/data/arcade.db`。執行 `python -m unittest discover -s tests` 會在本機建立臨時資料庫和測試服務，不會把成績寫進遊戲資料庫。

| 頁面 | 目前可用功能 |
| --- | --- |
| `/boxing.html` | A、D 出拳，按住 S 格擋，單人對練可按 Esc 暫停。選「畫我的臉」自訂角色，主選單右側會顯示自己的拳手。開始對戰後切換為 CPU 或線上對手。可在體感設定校準，或以 4 位數邀請碼建立或加入線上房間。 |
| `/arcade/records.html` | 排行榜和我的戰績。拳擊線上、恐龍單人與恐龍線上分開統計。 |
| `/js/dino/index.html` | P1 用 ↑、↓ 跳躍及蹲下，也可用鏡頭。P2 用 W、S。單人或本機雙人可按 Esc 暫停或繼續。「建立房間／加入房間」線上對戰：兩人都按「我準備好了」才倒數，同一個種子產生相同賽道，畫面上下分割，金框是自己。雙人以存活時間（取到 0.1 秒）決勝，同時出局比金幣，再相同即平手。落地前 150 毫秒內可預先輸入跳躍。開跑滿 5 秒首次出現翼龍，按住蹲下閃避。道具碰觸即生效，滿 5 秒首次隨機出現，之後每 5～10 秒出現一次，雙人各自抽取。每人每局可花 52 枚金幣復活一次，出局後 5 秒內點按鈕或按 R（本機 P2 按 F），復活後無敵 2 秒，等待時間不計分。已獲得的分數與累計收集數保留。可在遊戲下方展開道具圖鑑。雙倍金幣只加倍分數，平手仍比較實際枚數。 |
| `/motion.html` | 僅本機與私人入口提供。鏡頭切換、七動作測試、WebSocket 延遲及系統監控。 |

### 測試

使用 Node.js 22.7 以上版本執行 `node --test tests/*.test.mjs`。啟動服務後，執行 `node tests/smoke.mjs http://127.0.0.1:8000`，或將網址換成私人 443。測試會建立訪客房間。

公開 8443 刻意封鎖測試頁、健康檢查和 `/ws/poc`，因此不適用完整的 smoke 測試。請用未連 Tailscale 的裝置驗證兩款遊戲建房、排行榜及 [公開入口的存取限制](ARCHITECTURE.md#public-access)。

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

## 專案目錄結構

```text
.
├── backend/
│   ├── main.py              # FastAPI 入口、WebSocket 路由、靜態檔託管與系統監控
│   ├── rooms.py             # 4 位數邀請碼雙人房間：拳擊伺服器判定、恐龍種子同步與結算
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
├── tests/                   # Node.js、Python 與整合測試
├── ARCHITECTURE.md          # 架構、通訊協定與維運說明
└── README.md                # 本說明文件
```

---

## 目前進度（2026-12-17）

- [x] 完成兩台筆電真人連線、鏡頭授權、動作辨識與勝負判定測試。
- [x] 已在 Pi 部署雙人房間、SQLite 排行榜、我的戰績及自繪角色。
- [x] 私人 443 通過整合測試。公開 8443 已驗證 HTTPS、兩款遊戲的 WebSocket 建房及路徑限制。
- [x] Pi 已啟用 Wi-Fi 自動恢復服務，完成啟動檢查與模擬故障測試。
- [ ] 追蹤公開入口偶發逾時，驗證真實斷線後能否自動恢復。
- [ ] 測量跨網路對戰延遲與多房間承載量。

[5 人分工與維運細節](ARCHITECTURE.md#team)

## 授權

本專案使用之 MediaPipe 模型（`PoseLandmarker Full`）為 Apache 2.0 開源授權，其餘程式碼供 NCNU Linux 課程專題使用與展示。
