# AGENTS.md — Pi-Motion Arcade AI 協作規範

本檔案供 AI 助手在開始任務前自動讀取，以確保跨對話與多人協作時維持一致的架構與維運規範。

## 1. 開始任務前必讀
1. 先閱讀本機的 `HANDOFF.md`（若存在）了解最新實機狀態、已完成項目與下一步待辦。
2. 閱讀 `ARCHITECTURE.md` 與 `README.md` 掌握系統架構、通訊協定與 5 人分工邊界。

## 2. 已定案條件（未經使用者同意請勿擅自更動）
* **硬體條件（1A / 2A / 3A，零額外採購）**：
  * 鏡頭一律使用玩家筆電內建鏡頭或外接 USB 鏡頭（插在筆電上，由瀏覽器取用，不接樹莓派）。
  * 不使用任何 GPIO 電子零件。
  * 樹莓派為 Headless 伺服器，不接外接螢幕；玩家各自使用筆電螢幕。
* **遊戲人數範圍**：兩款遊戲（像素風拳擊、像素風恐龍大逃殺）目前皆先鎖定 **最多 2 人對戰**。
* **變更確認**：任何未確認的架構調整、硬體設定或系統服務修改，務必先與使用者討論並取得同意再執行。

## 3. 樹莓派維運注意事項
* **提權指令**：樹莓派 `sudo` 需要輸入密碼，凡需 `sudo` 的指令請提供明確指令內容，交由使用者於樹莓派終端機自行執行。
* **套件安裝**：在 Pi 3B（Debian 13 `aarch64`）上使用 `pip` 安裝套件時，建議加上 `--index-url https://pypi.org/simple` 以避免 `piwheels.org` 連線逾時。
* **算力分離原則**：AI 姿態辨識（MediaPipe `PoseLandmarker Full`）與遊戲畫面渲染皆跑在玩家瀏覽器端；樹莓派僅負責 FastAPI WebSocket 同步、權威判定、SQLite 排行榜與 ARM 系統監控。

## 4. 資安與 Git 衛生
* 唯一協作倉庫為 [joanne9en/Dino-Game](https://github.com/joanne9en/Dino-Game)。本機 `origin` 指向該倉庫，`main` 追蹤 `origin/main`。同步時確認目前分支，區分主線與尚未合併的功能分支。
* **Git 提交署名**：直接沿用本機倉庫設定的使用者本人 Git 帳號提交，**不要**改用匿名專案署名（如 `Pi-Motion Arcade`）。
* 公開遊玩網址（Tailscale Funnel 8443）可列於 `README.md`；但切勿將私人 Tailscale IP、私人管理入口帳密、Wi-Fi SSID 或本機 SSH 金鑰路徑寫入公開 Repo。
* 實機敏感連線資訊僅記錄於本機 `HANDOFF.md`（已列於 `.gitignore`）。

## 5. 進度同步
* 完成重要里程碑或變更樹莓派部署狀態後，請主動同步更新本機 `HANDOFF.md`，方便下次開新對話無縫接軌。
