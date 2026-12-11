# patrol-forecast

沖縄県の犯罪発生オープンデータに天気と月の満ち欠けを重ねて学び、状況に合わせてパトロールの順番を提案するデモです。地図は MachGL（Geolonia の地図ライブラリ）で描きます。

デモ画面: https://sugama-satsuki.github.io/patrol-forecast/

## できること

- **先月の振り返り**：学びに使っていない最新の 1 か月（2025年12月）の実際の被害と照らし合わせ、「提案どおりに回っていたら、巡回先・その時間帯で起きていた被害は何人か」を人数で出します。巡回で防げる割合（仮の値）を掛けて、救えたかもしれない人数を推定します。
- **今日の提案**：日付・時間帯・天気・気温を選ぶと、地域の町丁目から巡回先を選び、回る順番を地図に出します。月の満ち欠けは日付から計算します。
- **地図**：町丁目ごとの見込みを柱の高さで、巡回の順番を番号と点線で、実際の被害を赤い点で出します。夜と深夜の時間帯は夜の地図にします。背景は白地図・詳しい地図・航空写真から選べます。
- **見つかったパターン**：曜日・天気・気温・月の満ち欠けで、罪種ごとの件数がどれだけ増減するか（95% の幅つき）。
- **過去のデータ**：2023〜2025年の実際の被害を、地域・年・罪種・時間帯・天気（雨の日／降らない日）で絞り、地図・月ごとの件数と雨の量・雨の日と降らない日の比較・曜日×時刻の表・町丁目の順位で見られます。
- **GeonicDB**：犯罪の発生と日ごとの天気を NGSI-LD のエンティティ（`CrimeIncident`・`WeatherObserved`）にして GeonicDB に入れ、画面は開くたびにそこから読みます。読めないときは、同じ内容の控えのファイル（`public/data/history.json` など）を読み、画面にそう出します。予測の計算結果（見込み・係数）はファイルから読みます。

## データ

| 種類 | 出どころ | 確かさ |
|---|---|---|
| 犯罪の発生 | 沖縄県警察「犯罪発生情報のオープンデータ」2023〜2025年（7罪種・7,804件） | 実績 |
| 場所 | Geolonia 住所データの町丁目代表点 | 代表点（発生地点そのものではない） |
| 天気 | 気象庁「過去の気象データ検索」（那覇・宮古島・石垣島の日ごとの降水量の合計と最高気温） | 観測値（欠測の日は学習から外す） |
| 月の満ち欠け | 計算値 | 計算値 |

公開されている最新のデータが 2025 年分のため、「先月」は 2025年12月 です。

## 振り返りの結果（2025年12月・巡回先 10 か所）

| 回り方 | 那覇市 | 沖縄県の全市町村の合計 |
|---|---|---|
| 被害の総数（実績） | 112 人 | 246 人 |
| この提案（状況に合わせる） | 30 人 | 105 人 |
| 過去の多発地点を毎回まわる | 31 人 | 107 人 |
| データを使わずに回る（くじ引きの期待値） | 5.4 人 | 53 人 |

データを使うと、那覇市ではくじ引きの約 6 倍の被害地点を押さえられます。天気・月の満ち欠け・時間帯を加えた効果は「多発地点を毎回まわる」とほぼ同じです。

天気を気象庁の観測値にすると、大雨（10mm 以上）の日に自転車盗・オートバイ盗・車上ねらいが 2〜3 割減る傾向がはっきりしました（再解析の推定値を使っていたときは自転車盗だけ）。

## 使い方

```bash
nvm use                      # Node 24
npm ci
python3 scripts/build.py     # データを取得して public/data と data/ngsi-ld を作る
npm run dev                  # 地図のキーは .env.local の VITE_GEOLONIA_API_KEY
npm test && python3 -m unittest discover -s tests

# GeonicDB に登録（geonic CLI のプロファイルで）
geonic import data/ngsi-ld/crime_incidents.jsonl -p <プロファイル>
geonic import data/ngsi-ld/weather.jsonl -p <プロファイル>
# トークンで送るなら
GEONICDB_TOKEN=... GEONICDB_URL=https://playground.geonicdb.geolonia.com node scripts/load-geonicdb.mjs
```

### 画面が GeonicDB から読むしくみ

- 入れ先：`https://playground.geonicdb.geolonia.com`（`VITE_GEONICDB_URL` で変えられます）
- 画面は API キー（`VITE_GEONICDB_API_KEY`）を `/auth/nonce` と `/oauth/token` で 1 時間のトークンに換え、`/ngsi-ld/v1/entities?type=…&options=keyValues` を 1000 件ずつ読みます
- API キーには「`CrimeIncident` と `WeatherObserved` の GET だけ」を許すポリシーを付け、使えるサイトを `https://sugama-satsuki.github.io` と手元（`http://localhost:5173`・`http://localhost:4173`）に絞っています。画面のプログラムに入るので、秘密ではなく「ここからしか使えない鍵」として扱います

GitHub Pages に出すときは、リポジトリの Secrets に `VITE_GEOLONIA_API_KEY`（地図）と `VITE_GEONICDB_API_KEY`（GeonicDB）を入れます。地図のキーには許可する URL に `https://sugama-satsuki.github.io` を足します。

## 注意

- 警察に届けられた被害だけが対象です。届けが多い地域ほど「危ない」と出やすく、巡回が増えるとさらに届けが増える、という偏りが起こりえます。
- 「救えたかもしれない人」は推定です。巡回で防げる割合は仮の値で、画面で 10〜50% の間を動かせます。
