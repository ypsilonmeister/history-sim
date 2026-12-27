# 2026-12-27 裁定: 関東4家＋里見の盤面配置および非仮置き化（Issue #226 / #96）

## 決定

- 全国版 1560-05 盤面（`data/national/world_1560.json`・`sources/kanto.json`・`sources/stubs_kanto.json`）で、関東の4地域に代表勢力を配置し、**関東4家＋里見の計5勢力を非仮置き（通常勢力）化**する。
  - 武蔵（`musashi`）の支配勢力を **岩付太田（`ota-iwatsuki`、当主 `ota-sukemasa`）** とする。
  - 下総（`shimousa`）の支配勢力を **千葉（`chiba`、当主 `chiba-tanetomi`）** とし、`overlord: "hojo"` を設定する。
  - 常陸（`hitachi`）の支配勢力を **佐竹（`satake`、当主 `satake-yoshiaki`）** とする。
  - 下野（`shimotsuke`）の支配勢力を **結城（`yuki`、当主 `yuki-harutomo`）** とする（1国1地域盤面における北関東代表配置）。
  - 関東4家（`ota-iwatsuki`, `chiba`, `satake`, `yuki`）および **里見（`satomi`）** の `stub` を削除し、通常勢力（`treasury_supply: 200`）へ昇格する。
- 1560-05 時点の史実関係を追加する。
  - `{ between: ["chiba", "hojo"], kind: "subordinate" }`（千葉の北条従属）
  - `{ between: ["hojo", "ota-iwatsuki"], kind: "hostile" }`（北条と岩付太田の敵対）
  - `{ between: ["hojo", "satake"], kind: "hostile" }`（北条と佐竹の敵対）
  - `{ between: ["uesugi", "yura"], kind: "alliance" }`（由良の上杉方・協調関係。`kanto.json` `K-D32` / `W170-S08` 1560–1566期の上杉傾斜に基づく。武蔵・下野の能動化に伴い東上野が摩耗した際に上杉が味方である由良を併呑する不整合を防ぐ）
  - 岩付太田・北条と由良・上杉の2組は、ゆうやの裁定（2026-12-27）で北条の従属に改めた。根拠は `2026-12-27_issue-264_relations-1560.md` の3節と8節
- 6地域（`musashi`, `shimousa`, `hitachi`, `shimotsuke`, `kazusa`, `awa_boso`）の資源・地形は未精密の #127 テンプレート値のまま `provisional: true` を維持する。また、`stubs_kanto.json` の `places` 側にある複合支配の注記は改変せず維持する。

## 理由

1. **関東の真空地帯解消と里見の非仮置き化の両立（Issue #226 交差実験）**
   - 里見だけを非仮置き化すると、関東の北東側（武蔵・下総・常陸・下野）が空の仮置き地域のまま残るため北条・里見の力学が歪み、`spine-21`（甲相同盟の破綻）が落ちて必須 `2/9` に後退した。
   - 関東4家を盤面に配置し、里見と合わせて5家を非仮置き化することで、北条が里見・岩付太田・佐竹・千葉の史実構図のなかで動くようになり、`spine-21` が窓内合格に復帰して `11/43`（必須 `3/9`: `04, 21, 39`）を維持した。
2. **副次的な盤面安定**
   - `omi_north` の想定外支配回数（N1）が `23 → 17` に減少し、越後（`echigo`）・上総（`kazusa`）の保持も維持される。
   - エンジン規則は一切変更しておらず、Issue #46 対照テスト・川中島参照事実・尾張 S-1・ターゲット 10/10 はすべて無傷で通る。

## 影響と既知のトレードオフ

- 振幅0・シード0 での全国版スパインは `11/43`・必須 `3/9`（`04, 21, 39` 合格）。
- `world_1560.json` の変更に伴い、全フラグ 0 の `national_1560` 基準ハッシュ（`ui/src/integration/authority.integration.test.ts`）と世界線記録（`docs/worldline/national_1560.md`）を更新する。
- 関東6地域の資源・地形の精査（`provisional: true` の解消）や、`#226` の一般則（別方面集中の和睦・`PEACE_HOLDS`・石高比例など）は後続 PR で扱う。
