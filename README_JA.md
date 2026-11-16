# Vectaix AI

[GitHub](https://github.com/Asher-S-Wu/Vectaix-AI)

計画、ツールの実行、資料調査、文書作成を行う Agent ワークスペースです。管理者は `/settings?section=admin` でモデル接続、Skills CLI による共有スキル、画像・音声サービスを管理します。

対話 Agent は DeepSeek の deepseek-flash を使用し、検索、リンク閲覧、文書解析、画像理解、音声入力・読み上げを1つの API キーで利用します。独立したメディア制作では従来の画像・音声サービスを使用します。認証情報はサーバーで暗号化して保存します。

Next.js、React、MongoDB を使用し、Railway の永続ストレージと Railpack 設定でデプロイします。

設定と検証手順は[中国語ガイド](README_ZH.md)をご覧ください。
