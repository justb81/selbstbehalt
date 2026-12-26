# Changelog

## [1.18.1](https://github.com/justb81/selbstbehalt/compare/v1.18.0...v1.18.1) (2026-12-26)


### Build System

* **deps:** bump the actions-all group across 1 directory with 2 updates ([#657](https://github.com/justb81/selbstbehalt/issues/657)) ([af7751a](https://github.com/justb81/selbstbehalt/commit/af7751ad13f5f5bfd5252e8959ccbaa006f1ece1))
* **deps:** bump the npm-minor-patch group with 5 updates ([#658](https://github.com/justb81/selbstbehalt/issues/658)) ([4439dd0](https://github.com/justb81/selbstbehalt/commit/4439dd0b5acfdba4e079921477c14a8a0aadad90))

## [1.18.0](https://github.com/justb81/selbstbehalt/compare/v1.17.0...v1.18.0) (2026-12-23)

### Features

- **frontend:** bring persons, covers and contracts together under "Familie" ([#652](https://github.com/justb81/selbstbehalt/issues/652)) ([104b607](https://github.com/justb81/selbstbehalt/commit/104b607e51273858c815bebaa196d3bcb08cf50c)), refs [#351](https://github.com/justb81/selbstbehalt/issues/351)
- **frontend:** enter benefits one tariff area at a time ([#653](https://github.com/justb81/selbstbehalt/issues/653)) ([e196ed8](https://github.com/justb81/selbstbehalt/commit/e196ed893eaf3f0fd14755ae45b96a5c0a7e3826))
- **frontend:** mail or call the practice from the clarification step ([#648](https://github.com/justb81/selbstbehalt/issues/648)) ([3006b9b](https://github.com/justb81/selbstbehalt/commit/3006b9b2782bdedca40194fb84482d1dd4e50c11))
- **frontend:** take a person in with three short steps ([#655](https://github.com/justb81/selbstbehalt/issues/655)) ([dc4e40c](https://github.com/justb81/selbstbehalt/commit/dc4e40c2881b058d39ce58c71f90cb5f11e3b9f9)), refs [#468](https://github.com/justb81/selbstbehalt/issues/468)
- keep premium, deductible and benefits per tariff component ([#651](https://github.com/justb81/selbstbehalt/issues/651)) ([ed916c1](https://github.com/justb81/selbstbehalt/commit/ed916c1e1004185f74f5a6a11207d56f87d6bf8b)), refs [#363](https://github.com/justb81/selbstbehalt/issues/363) [#365](https://github.com/justb81/selbstbehalt/issues/365)
- manage billing services with phone and portal ([#650](https://github.com/justb81/selbstbehalt/issues/650)) ([68e1499](https://github.com/justb81/selbstbehalt/commit/68e14999f1de9f1d3e2305e07733a562ff3c8cf4))
- manage practices and recognise them on invoices ([#646](https://github.com/justb81/selbstbehalt/issues/646)) ([ca2c204](https://github.com/justb81/selbstbehalt/commit/ca2c204f007859be2d0167444c0831ec67a68e8e)), refs [#361](https://github.com/justb81/selbstbehalt/issues/361)
- pay an invoice with a girocode ([#649](https://github.com/justb81/selbstbehalt/issues/649)) ([86491f5](https://github.com/justb81/selbstbehalt/commit/86491f5ae3f5ca511c43ed207960603b5748ec2e))

### Bug Fixes

- **frontend:** write the csp header file when the generator runs on windows ([#654](https://github.com/justb81/selbstbehalt/issues/654)) ([a7de480](https://github.com/justb81/selbstbehalt/commit/a7de480b0527fb507ab093f4f875d02221ecf22e))

## [1.17.0](https://github.com/justb81/selbstbehalt/compare/v1.16.9...v1.17.0) (2026-12-23)

### Features

- **backend:** add streamable http mcp server ([#621](https://github.com/justb81/selbstbehalt/issues/621)) ([3850b50](https://github.com/justb81/selbstbehalt/commit/3850b50a60b58e2c8f1b6fe54fc1e3c0fa762945))
- **frontend:** group the invoice list by what happens next ([#636](https://github.com/justb81/selbstbehalt/issues/636)) ([c3de169](https://github.com/justb81/selbstbehalt/commit/c3de169f08d165571ae66e87b49ed7963924d79e))
- **frontend:** recognise the patient and keep the name editable ([#643](https://github.com/justb81/selbstbehalt/issues/643)) ([06256f9](https://github.com/justb81/selbstbehalt/commit/06256f9a861a89c23264b058a3ef38f065173c87))
- **frontend:** replace the dashboard with the "Heute" start page ([#635](https://github.com/justb81/selbstbehalt/issues/635)) ([7a4c471](https://github.com/justb81/selbstbehalt/commit/7a4c47159191e3607ea7595e016ac80e055e3e83))
- **frontend:** turn the invoice page into one step after another ([#641](https://github.com/justb81/selbstbehalt/issues/641)) ([86b414e](https://github.com/justb81/selbstbehalt/commit/86b414ea4e0c336f9d67e21d17d23279dff9493d))
- **invoices:** ask the practice about flagged positions ([#627](https://github.com/justb81/selbstbehalt/issues/627)) ([951089d](https://github.com/justb81/selbstbehalt/commit/951089d26492a66319a732a3e3a5c92aeed04088))
- **invoices:** check amounts against the fee and the printed total ([#623](https://github.com/justb81/selbstbehalt/issues/623)) ([15dfa6b](https://github.com/justb81/selbstbehalt/commit/15dfa6bb18662f18499ee8fdba31d83d1bd7a71e))
- **scan:** open the camera at once and retake only the bad page ([#644](https://github.com/justb81/selbstbehalt/issues/644)) ([dfdcae3](https://github.com/justb81/selbstbehalt/commit/dfdcae3c5b3655afe4debb7cf5ade2eb31f6ff46)), refs [#380](https://github.com/justb81/selbstbehalt/issues/380)
- **scan:** show first what stands out after reading an invoice ([#645](https://github.com/justb81/selbstbehalt/issues/645)) ([8c6d92b](https://github.com/justb81/selbstbehalt/commit/8c6d92b2df1adf5fd7be0879c71ce071d0edf0e6))

### Bug Fixes

- **docker:** remove fixable vulnerabilities from the runtime images ([#622](https://github.com/justb81/selbstbehalt/issues/622)) ([6e437be](https://github.com/justb81/selbstbehalt/commit/6e437be222fde8cb444c7814ca7527acf3fe0d20))
- **frontend:** measure tariff caps at the treatment date ([#640](https://github.com/justb81/selbstbehalt/issues/640)) ([2e464e0](https://github.com/justb81/selbstbehalt/commit/2e464e0e45576ace91d654ac0344d4cee17d4b87))
- **invoices:** derive self-paid amount and yearly refund after the deductible ([#620](https://github.com/justb81/selbstbehalt/issues/620)) ([c8e3d5e](https://github.com/justb81/selbstbehalt/commit/c8e3d5ef8ec9065048a7b0c2bbee549d951c94aa))
- **scan:** keep reading an invoice when one date is misread ([#642](https://github.com/justb81/selbstbehalt/issues/642)) ([a759ba1](https://github.com/justb81/selbstbehalt/commit/a759ba168c95c17567af617f840acfb6cb66ddb2))

### Miscellaneous

- **tooling:** share script helpers and test configuration ([#628](https://github.com/justb81/selbstbehalt/issues/628)) ([08bc5ad](https://github.com/justb81/selbstbehalt/commit/08bc5ad99f1ee2588443a09f979c92236654c4a4))

### Refactoring

- **backend:** drop the mapping layer and share route helpers ([#625](https://github.com/justb81/selbstbehalt/issues/625)) ([67ef41c](https://github.com/justb81/selbstbehalt/commit/67ef41cba15bea4680f54177ec66309e99dada3b))
- **frontend:** define shared code once and remove dead code ([#633](https://github.com/justb81/selbstbehalt/issues/633)) ([1a7c712](https://github.com/justb81/selbstbehalt/commit/1a7c71260573daa56182e14d14ac7fd026c9bbbb))
- **medic-invoice-check:** trim the scan package and deduplicate the parser ([#629](https://github.com/justb81/selbstbehalt/issues/629)) ([a1b83e4](https://github.com/justb81/selbstbehalt/commit/a1b83e404f0f1e5c682263a288870012df627784))

### Build System

- check out text files with lf line endings ([#624](https://github.com/justb81/selbstbehalt/issues/624)) ([e9e47e0](https://github.com/justb81/selbstbehalt/commit/e9e47e060870cab27c21a403884f5d3013e41e2d))
- **deps:** bump hono from 4.13.23 to 5.0.3 in the npm-major group ([#632](https://github.com/justb81/selbstbehalt/issues/632)) ([ade91af](https://github.com/justb81/selbstbehalt/commit/ade91af7279e6b3ab9a809aacf88795c94aedafe))
- **deps:** bump the actions-all group across 1 directory with 4 updates ([#616](https://github.com/justb81/selbstbehalt/issues/616)) ([61c22cf](https://github.com/justb81/selbstbehalt/commit/61c22cf666e4893c4e8021865cf87e44a6996fe2))
- **deps:** bump the actions-all group across 2 directories with 5 updates ([#630](https://github.com/justb81/selbstbehalt/issues/630)) ([a0f1a28](https://github.com/justb81/selbstbehalt/commit/a0f1a2820273b4dd8af604cd53ab55b64d7febfb))
- **deps:** bump the npm-minor-patch group across 1 directory with 10 updates ([#631](https://github.com/justb81/selbstbehalt/issues/631)) ([6941dcc](https://github.com/justb81/selbstbehalt/commit/6941dccb1498e2f0ea573263c4d3a69d9b74e95d))
- **deps:** bump the npm-minor-patch group with 22 updates ([#619](https://github.com/justb81/selbstbehalt/issues/619)) ([6aeec05](https://github.com/justb81/selbstbehalt/commit/6aeec0535a3181b1450594bacaa80d234963bcc7))

## [1.16.9](https://github.com/justb81/selbstbehalt/compare/v1.16.8...v1.16.9) (2026-12-07)

### Bug Fixes

- **docker:** pin node base images to 24 lts ([#612](https://github.com/justb81/selbstbehalt/issues/612)) ([2822fa9](https://github.com/justb81/selbstbehalt/commit/2822fa971831ee846b6d76718ab6a0e3bb592512))

## [1.16.8](https://github.com/justb81/selbstbehalt/compare/v1.16.7...v1.16.8) (2026-12-07)

### Build System

- **deps:** bump the docker-all group across 2 directories with 2 updates ([#609](https://github.com/justb81/selbstbehalt/issues/609)) ([4a8b948](https://github.com/justb81/selbstbehalt/commit/4a8b948e5935215b86c98b97daea3697f37314a7))
- **deps:** bump the docker-compose-all group across 2 directories with 2 updates ([#608](https://github.com/justb81/selbstbehalt/issues/608)) ([03d4b78](https://github.com/justb81/selbstbehalt/commit/03d4b78bf4f95b361501f18767c4ddb854b4e0e3))
- **deps:** bump the npm-minor-patch group with 5 updates ([#610](https://github.com/justb81/selbstbehalt/issues/610)) ([578a704](https://github.com/justb81/selbstbehalt/commit/578a704d1aa61089a7ab17dc71158881e73572ed))

## [1.16.7](https://github.com/justb81/selbstbehalt/compare/v1.16.6...v1.16.7) (2026-12-07)

### Bug Fixes

- **deps:** drop gosu, bump nginx to 1.30, patch dev advisories, dependabot for docker ([#606](https://github.com/justb81/selbstbehalt/issues/606)) ([2369a2e](https://github.com/justb81/selbstbehalt/commit/2369a2e98e004831b63b95efa95e2a9b676218d3))

## [1.16.6](https://github.com/justb81/selbstbehalt/compare/v1.16.5...v1.16.6) (2026-12-05)

### Build System

- **deps:** bump the actions-all group with 3 updates ([#603](https://github.com/justb81/selbstbehalt/issues/603)) ([89f0885](https://github.com/justb81/selbstbehalt/commit/89f088533c39d74f6a5dfb91713d3d3ae2232876))
- **deps:** bump the npm-minor-patch group with 14 updates ([#604](https://github.com/justb81/selbstbehalt/issues/604)) ([ddc9c87](https://github.com/justb81/selbstbehalt/commit/ddc9c8748492d454b1c5b100d070ff68ef5168a0))

## [1.16.5](https://github.com/justb81/selbstbehalt/compare/v1.16.4...v1.16.5) (2026-12-01)

### Build System

- **deps-dev:** bump the dev-dependencies group across 1 directory with 5 updates ([#594](https://github.com/justb81/selbstbehalt/issues/594)) ([f8c55c5](https://github.com/justb81/selbstbehalt/commit/f8c55c58307b21e991717ddf0a7f8c8833612ba5))
- **deps-dev:** bump the npm-major group across 1 directory with 2 updates ([#602](https://github.com/justb81/selbstbehalt/issues/602)) ([adb0825](https://github.com/justb81/selbstbehalt/commit/adb08258f827c27b7336d7f35248a5036e19914f))
- **deps:** bump anchore/sbom-action ([#600](https://github.com/justb81/selbstbehalt/issues/600)) ([d44b254](https://github.com/justb81/selbstbehalt/commit/d44b2546da6acdf0941bca4b7c57775f6b402701))
- **deps:** bump codeql-action to 4.39.4 and consolidate dependabot groups ([#599](https://github.com/justb81/selbstbehalt/issues/599)) ([669c2b2](https://github.com/justb81/selbstbehalt/commit/669c2b28521a0275efbbff7d12b70c205c4d862a))
- **deps:** bump the npm-minor-patch group with 6 updates ([#601](https://github.com/justb81/selbstbehalt/issues/601)) ([4b3db4d](https://github.com/justb81/selbstbehalt/commit/4b3db4d6f99874357719a583bbfef933d811c694))

## [1.16.4](https://github.com/justb81/selbstbehalt/compare/v1.16.3...v1.16.4) (2026-11-28)

### Build System

- **deps-dev:** bump @testing-library/jest-dom from 7.0.1 to 8.0.0 ([#596](https://github.com/justb81/selbstbehalt/issues/596)) ([84c5a56](https://github.com/justb81/selbstbehalt/commit/84c5a56ebe6d35bd3c84d5b54922121c31d8b430))
- **deps:** bump the prod-dependencies group with 3 updates ([#595](https://github.com/justb81/selbstbehalt/issues/595)) ([2fdbed2](https://github.com/justb81/selbstbehalt/commit/2fdbed2236e338458ec25b736bc2142d5fd58d79))

## [1.16.3](https://github.com/justb81/selbstbehalt/compare/v1.16.2...v1.16.3) (2026-11-26)

### Bug Fixes

- **frontend:** apply modern-web-guidance audit fixes ([#590](https://github.com/justb81/selbstbehalt/issues/590)) ([59c02ee](https://github.com/justb81/selbstbehalt/commit/59c02eee86712731eca05cfd939e04b3d5efcb8f))

## [1.16.2](https://github.com/justb81/selbstbehalt/compare/v1.16.1...v1.16.2) (2026-11-26)

### Miscellaneous

- combine dependabot PRs and fix supply-chain policy ([#555](https://github.com/justb81/selbstbehalt/issues/555)) ([408179b](https://github.com/justb81/selbstbehalt/commit/408179b2e792ce01f7786de86e2b469c0f066f4f))
- release 1.16.2 ([#587](https://github.com/justb81/selbstbehalt/issues/587)) ([f113686](https://github.com/justb81/selbstbehalt/commit/f113686e51918b538a053c16c6d9997c1ce05d9e))
- release-please-config to show hidden types ([1c78572](https://github.com/justb81/selbstbehalt/commit/1c78572200e96df8b2c76d1fe90834e4096fbfe7))

### Refactoring

- replace deprecated $lib alias with #lib subpath imports ([#571](https://github.com/justb81/selbstbehalt/issues/571)) ([3873983](https://github.com/justb81/selbstbehalt/commit/38739839e581c3c288e0df06c8c1252f7e178756))

### Build System

- **deps-dev:** bump @sveltejs/kit to 3.0.0 ([#566](https://github.com/justb81/selbstbehalt/issues/566)) ([882ce58](https://github.com/justb81/selbstbehalt/commit/882ce588137cb93d8599a494a6cfa1b781607615))
- **deps-dev:** bump the dev-dependencies group across 1 directory with 22 updates ([#548](https://github.com/justb81/selbstbehalt/issues/548)) ([61dd677](https://github.com/justb81/selbstbehalt/commit/61dd6770850e6779e20e325a22322335cd646fac))
- **deps-dev:** bump the dev-dependencies group with 5 updates ([#561](https://github.com/justb81/selbstbehalt/issues/561)) ([a281a82](https://github.com/justb81/selbstbehalt/commit/a281a825280d11346e0cf32d0c2ddb83ac3b5d52))
- **deps-dev:** bump the dev-dependencies group with 8 updates ([#567](https://github.com/justb81/selbstbehalt/issues/567)) ([3a9b9d4](https://github.com/justb81/selbstbehalt/commit/3a9b9d473b16e0d355884dca07ed046210dd0dc3))
- **deps:** bump codeql-action, bits-ui and @lucide/svelte ([#565](https://github.com/justb81/selbstbehalt/issues/565)) ([ca9ec5f](https://github.com/justb81/selbstbehalt/commit/ca9ec5f531dfe133488bc4541f0e7e1879537d1e))
- **deps:** bump docker/login-action from 4.6.0 to 4.7.0 ([#559](https://github.com/justb81/selbstbehalt/issues/559)) ([3f3f9b2](https://github.com/justb81/selbstbehalt/commit/3f3f9b29427bdea73e6e8327e2e3119024b3d66e))
- **deps:** bump docker/login-action from 4.7.0 to 4.8.0 ([#577](https://github.com/justb81/selbstbehalt/issues/577)) ([2e1f5cc](https://github.com/justb81/selbstbehalt/commit/2e1f5ccb606843643caa588c559492490784bdf1))
- **deps:** bump sigstore/cosign-installer from 4.1.2 to 4.1.3 ([#576](https://github.com/justb81/selbstbehalt/issues/576)) ([9b8626a](https://github.com/justb81/selbstbehalt/commit/9b8626a8ce652b8a34174e56ff843906fe368359))
- **deps:** bump tailwind-variants from 3.3.1 to 4.0.1 ([#569](https://github.com/justb81/selbstbehalt/issues/569)) ([88d7f07](https://github.com/justb81/selbstbehalt/commit/88d7f079aed2fc0e9947a83a2a200ad4761df3ef))
- **deps:** bump the prod-dependencies group across 1 directory with 3 updates ([#568](https://github.com/justb81/selbstbehalt/issues/568)) ([7c05b3c](https://github.com/justb81/selbstbehalt/commit/7c05b3cda17c5d3727bf7fda7454e8a2af68f61e))
- **deps:** bump the prod-dependencies group across 1 directory with 4 updates ([#557](https://github.com/justb81/selbstbehalt/issues/557)) ([c752636](https://github.com/justb81/selbstbehalt/commit/c752636e08a8e669179dcf76dfb456fa189f61bd))
- **deps:** bump the prod-dependencies group with 5 updates ([#581](https://github.com/justb81/selbstbehalt/issues/581)) ([814647a](https://github.com/justb81/selbstbehalt/commit/814647a42f7dc929691770c25f6ec133d343919a))
- **deps:** bundle open dependabot updates ([#586](https://github.com/justb81/selbstbehalt/issues/586)) ([1c9e51d](https://github.com/justb81/selbstbehalt/commit/1c9e51d3e2c7c694d3e22e717612ae7bd19889da))

## [1.16.1](https://github.com/justb81/selbstbehalt/compare/v1.16.0...v1.16.1) (2026-10-24)

### Bug Fixes

- resolve dependabot PR check failures ([#541](https://github.com/justb81/selbstbehalt/issues/541)) ([02a99f7](https://github.com/justb81/selbstbehalt/commit/02a99f7759997347595c6fcdab2b9d017d68f43c))

## [1.16.0](https://github.com/justb81/selbstbehalt/compare/v1.15.2...v1.16.0) (2026-09-02)

### Features

- **api:** flat insured list and invoices?include=positions, kill the N+1 fan-outs ([#472](https://github.com/justb81/selbstbehalt/issues/472)) ([ab4651e](https://github.com/justb81/selbstbehalt/commit/ab4651e1db6783f28a6bbefa74c22f5d6f53f5e2))
- **frontend:** replace raw form controls with shadcn primitives ([#471](https://github.com/justb81/selbstbehalt/issues/471)) ([3a15a84](https://github.com/justb81/selbstbehalt/commit/3a15a84da834e2a7d4d36a90ef6866e53821e73e)), closes [#462](https://github.com/justb81/selbstbehalt/issues/462)
- **frontend:** split contracts/[id] into shadcn form components ([#476](https://github.com/justb81/selbstbehalt/issues/476)) ([05992c5](https://github.com/justb81/selbstbehalt/commit/05992c5a2e47b8358899626e4b77dfeb64ecd98f)), closes [#445](https://github.com/justb81/selbstbehalt/issues/445) [#465](https://github.com/justb81/selbstbehalt/issues/465)
- **frontend:** URL-synchronisierter Filterzustand + Nav-/Breadcrumb-Details ([#474](https://github.com/justb81/selbstbehalt/issues/474)) ([f84d7cb](https://github.com/justb81/selbstbehalt/commit/f84d7cbaaddf38e81f1d1c20c1b2bb7d2af5c0a9))

## [1.15.2](https://github.com/justb81/selbstbehalt/compare/v1.15.1...v1.15.2) (2026-09-02)

### Bug Fixes

- **backend:** block cross-site state-changing requests (CSRF) ([#435](https://github.com/justb81/selbstbehalt/issues/435)) ([9431a01](https://github.com/justb81/selbstbehalt/commit/9431a0140689c15293c25f61f0427fc22826a412)), closes [#404](https://github.com/justb81/selbstbehalt/issues/404)
- **backend:** report only the backup file name on db import ([#424](https://github.com/justb81/selbstbehalt/issues/424)) ([f4fb5f7](https://github.com/justb81/selbstbehalt/commit/f4fb5f79c431901b12eaf4e1b78547f45efd4bcd)), closes [#411](https://github.com/justb81/selbstbehalt/issues/411)
- **backend:** write initial review event inside the invoice transaction ([#423](https://github.com/justb81/selbstbehalt/issues/423)) ([6856215](https://github.com/justb81/selbstbehalt/commit/68562157eef0571c6fd19f1d912130f3ec41aff1)), closes [#412](https://github.com/justb81/selbstbehalt/issues/412)
- **ci:** pin actions to commit shas and set least-privilege permissions ([#426](https://github.com/justb81/selbstbehalt/issues/426)) ([b350709](https://github.com/justb81/selbstbehalt/commit/b3507093b2906f932ef57c4ddd6a88af10126120)), closes [#420](https://github.com/justb81/selbstbehalt/issues/420) [#421](https://github.com/justb81/selbstbehalt/issues/421)
- **frontend:** keep position cents in sync with the category amount ([#425](https://github.com/justb81/selbstbehalt/issues/425)) ([d932a98](https://github.com/justb81/selbstbehalt/commit/d932a987054cd09437e2126bc605cf6516b6fa7c)), closes [#409](https://github.com/justb81/selbstbehalt/issues/409)
- **medic-invoice-check:** harden pdf.js against untrusted invoice PDFs ([#434](https://github.com/justb81/selbstbehalt/issues/434)) ([7355053](https://github.com/justb81/selbstbehalt/commit/73550536ea8db2e4001aaf06fd8caf9bcefda587)), closes [#415](https://github.com/justb81/selbstbehalt/issues/415)
- **shared:** read "heute" from the local calendar day, not UTC ([#447](https://github.com/justb81/selbstbehalt/issues/447)) ([f24be36](https://github.com/justb81/selbstbehalt/commit/f24be364dda8714fb2f0201d029c558329b922ac)), closes [#440](https://github.com/justb81/selbstbehalt/issues/440)

## [1.15.1](https://github.com/justb81/selbstbehalt/compare/v1.15.0...v1.15.1) (2026-08-27)

### Bug Fixes

- **frontend:** drop the redundant toast colour overrides ([#398](https://github.com/justb81/selbstbehalt/issues/398)) ([8383226](https://github.com/justb81/selbstbehalt/commit/838322631e8a25e03b537ad556c18b56c66f2f35)), closes [#396](https://github.com/justb81/selbstbehalt/issues/396)
- **frontend:** report an unreachable server instead of faking a healthy page ([#394](https://github.com/justb81/selbstbehalt/issues/394)) ([c0f353e](https://github.com/justb81/selbstbehalt/commit/c0f353e88633cdebb23bb740e424222aeca19566))
- **frontend:** stop swallowing read failures outside /stats ([#397](https://github.com/justb81/selbstbehalt/issues/397)) ([f52a869](https://github.com/justb81/selbstbehalt/commit/f52a869d86c73c47964e76fef83a06157e85ce9a))
- **medic-invoice-check:** show text-layer pages in the scan preview ([#400](https://github.com/justb81/selbstbehalt/issues/400)) ([174b5b1](https://github.com/justb81/selbstbehalt/commit/174b5b1574dedad8a611be064c23a4fe7a23824a)), closes [#362](https://github.com/justb81/selbstbehalt/issues/362) [#278](https://github.com/justb81/selbstbehalt/issues/278)

## [1.15.0](https://github.com/justb81/selbstbehalt/compare/v1.14.0...v1.15.0) (2026-08-26)

### Features

- **deploy:** add Caddy reverse-proxy example with a DNS-01 option ([#348](https://github.com/justb81/selbstbehalt/issues/348)) ([37d816f](https://github.com/justb81/selbstbehalt/commit/37d816f1e577fa8d93ca60f52afeab7476a160c8)), closes [#344](https://github.com/justb81/selbstbehalt/issues/344)

### Bug Fixes

- **frontend:** feed prior claims and patient age into the Erstattungs-Engine ([#389](https://github.com/justb81/selbstbehalt/issues/389)) ([0121580](https://github.com/justb81/selbstbehalt/commit/0121580e0f85b99f820cef1ef7bc47f5cd6bea58))
- **frontend:** name a versicherte Person by her name, not her tariff ([#390](https://github.com/justb81/selbstbehalt/issues/390)) ([5add461](https://github.com/justb81/selbstbehalt/commit/5add461779dd29672e993c66762ee33b2a1d5d88)), closes [#358](https://github.com/justb81/selbstbehalt/issues/358) [#351](https://github.com/justb81/selbstbehalt/issues/351)

## [1.14.0](https://github.com/justb81/selbstbehalt/compare/v1.13.0...v1.14.0) (2026-08-01)

### Features

- **ocr:** pin ppu-paddle-ocr 6.2.0's four changed defaults explicitly ([#325](https://github.com/justb81/selbstbehalt/issues/325)) ([4eae142](https://github.com/justb81/selbstbehalt/commit/4eae1420304257c360dceab8dba85e8298432dae)), closes [#315](https://github.com/justb81/selbstbehalt/issues/315)
- **ocr:** switch on-device OCR to PP-OCRv6-tiny (.onnx, not .ort) ([#327](https://github.com/justb81/selbstbehalt/issues/327)) ([86f1395](https://github.com/justb81/selbstbehalt/commit/86f1395f6a7380b3c439ada9e6a65a961e490c2c))

## [1.13.0](https://github.com/justb81/selbstbehalt/compare/v1.12.0...v1.13.0) (2026-07-25)

### Features

- **ocr:** show the scanned page in the review, and scan multi-page image invoices ([#314](https://github.com/justb81/selbstbehalt/issues/314)) ([4396a3f](https://github.com/justb81/selbstbehalt/commit/4396a3f0c9a63030e970e3f7ea5cd4bd82c222e5))

## [1.12.0](https://github.com/justb81/selbstbehalt/compare/v1.11.3...v1.12.0) (2026-07-25)

### Features

- detect, store and monitor the Zahlungsziel of an invoice ([#313](https://github.com/justb81/selbstbehalt/issues/313)) ([36fde3f](https://github.com/justb81/selbstbehalt/commit/36fde3fa943e9f20b6b121e8c01204a6b04b4e9a)), closes [#288](https://github.com/justb81/selbstbehalt/issues/288)
- **erstattung:** support generally non-reimbursable invoices via the tariff ([#311](https://github.com/justb81/selbstbehalt/issues/311)) ([13afb4c](https://github.com/justb81/selbstbehalt/commit/13afb4cb3c2c63ea3d4adc85e48bbccf5520f74d))
- **ocr:** warn on poor capture quality before OCR and guide the shot live ([#312](https://github.com/justb81/selbstbehalt/issues/312)) ([9c345b4](https://github.com/justb81/selbstbehalt/commit/9c345b4ab46282db188409148f0b1b54457424e2))

### Bug Fixes

- **deps:** bump @hono/node-server to 2.0.10 and gate typescript majors ([#303](https://github.com/justb81/selbstbehalt/issues/303)) ([321b2b3](https://github.com/justb81/selbstbehalt/commit/321b2b3a6eeda689ad7e3af0777d41567e0148fc))

## [1.11.3](https://github.com/justb81/selbstbehalt/compare/v1.11.2...v1.11.3) (2026-07-22)

### Bug Fixes

- prefill expected refund on submit & scope excludes check to treatment date ([#300](https://github.com/justb81/selbstbehalt/issues/300)) ([b36b385](https://github.com/justb81/selbstbehalt/commit/b36b385c84ca03658cadbf59a08f240f4ffb7dd6))

## [1.11.2](https://github.com/justb81/selbstbehalt/compare/v1.11.1...v1.11.2) (2026-07-18)

### Bug Fixes

- **medic-invoice-check:** recalc total when a position is removed ([#298](https://github.com/justb81/selbstbehalt/issues/298)) ([ac2ba52](https://github.com/justb81/selbstbehalt/commit/ac2ba52159383b1777effa696a5b9f3202755582)), closes [#287](https://github.com/justb81/selbstbehalt/issues/287)

## [1.11.1](https://github.com/justb81/selbstbehalt/compare/v1.11.0...v1.11.1) (2026-07-17)

### Bug Fixes

- **medic-invoice-check:** make camera preview fullscreen on capture ([#285](https://github.com/justb81/selbstbehalt/issues/285)) ([8bb0351](https://github.com/justb81/selbstbehalt/commit/8bb0351c07fe4c3a13618843973e454a38ab0d8f))

## [1.11.0](https://github.com/justb81/selbstbehalt/compare/v1.10.0...v1.11.0) (2026-07-17)

### Features

- **medic-invoice-check:** unify camera entry point and raise capture resolution ([#282](https://github.com/justb81/selbstbehalt/issues/282)) ([874e5ea](https://github.com/justb81/selbstbehalt/commit/874e5ea818ea2c5f58f27fa0ab3b82fb90e42e4e)), closes [#280](https://github.com/justb81/selbstbehalt/issues/280)
- **ocr:** pdf-textlayer direkt auslesen statt rasterisieren+ocr ([#278](https://github.com/justb81/selbstbehalt/issues/278)) ([#283](https://github.com/justb81/selbstbehalt/issues/283)) ([a26a48f](https://github.com/justb81/selbstbehalt/commit/a26a48f250bdf9066888a2d93f1a19a12b4b634f))

## [1.10.0](https://github.com/justb81/selbstbehalt/compare/v1.9.0...v1.10.0) (2026-07-12)

### Features

- **invoices:** rechnungs-workflow als zwei parallele tracks ([#276](https://github.com/justb81/selbstbehalt/issues/276)) ([433d2ad](https://github.com/justb81/selbstbehalt/commit/433d2ad8ee7cf0d04b9942c25e71561d01a3c7ce))

## [1.9.0](https://github.com/justb81/selbstbehalt/compare/v1.8.2...v1.9.0) (2026-07-12)

### Features

- **frontend:** erstattung je kategorie erfassen ([#273](https://github.com/justb81/selbstbehalt/issues/273)) ([3c83f1f](https://github.com/justb81/selbstbehalt/commit/3c83f1f0d7da14115f4b995e0ddf347f06cf9d67))
- **frontend:** leistungsbereich je position manuell korrigierbar ([#275](https://github.com/justb81/selbstbehalt/issues/275)) ([96dda22](https://github.com/justb81/selbstbehalt/commit/96dda22fcf31761844fe9f8d7a965a599f671a0f))

## [1.8.2](https://github.com/justb81/selbstbehalt/compare/v1.8.1...v1.8.2) (2026-07-09)

### Bug Fixes

- **frontend:** remember install-toast dismissal for the session ([#263](https://github.com/justb81/selbstbehalt/issues/263)) ([2d387b2](https://github.com/justb81/selbstbehalt/commit/2d387b2a911c34f0751f216d49ecc0052fd37448))
- **frontend:** unify breadcrumb navigation across all pages ([#264](https://github.com/justb81/selbstbehalt/issues/264)) ([009b60b](https://github.com/justb81/selbstbehalt/commit/009b60b01478dbcc6a2479f51435e7d050dbeeca))

## [1.8.1](https://github.com/justb81/selbstbehalt/compare/v1.8.0...v1.8.1) (2026-07-09)

### Bug Fixes

- **invoices:** read legacy Auslagenersatz positions without schema error ([#253](https://github.com/justb81/selbstbehalt/issues/253)) ([6015511](https://github.com/justb81/selbstbehalt/commit/6015511a81bb1dd681718663bef335268862dcf3))
- **medic-invoice-check:** don't parse FDI-Zahnangaben as GOÄ/GOZ-Ziffer ([#256](https://github.com/justb81/selbstbehalt/issues/256)) ([519a870](https://github.com/justb81/selbstbehalt/commit/519a870643ae0ae774eee5f40e8281290ba98a78))
- **medic-invoice-check:** harden §9-GOZ summary detection and restore NUL pair separator ([#260](https://github.com/justb81/selbstbehalt/issues/260)) ([d53e7e4](https://github.com/justb81/selbstbehalt/commit/d53e7e4b1651005d12b111e5aa2c5b35549fb453))
- **medic-invoice-check:** keep per-position GOÄ/GOZ category after a scan ([#255](https://github.com/justb81/selbstbehalt/issues/255)) ([877125f](https://github.com/justb81/selbstbehalt/commit/877125fe6fb263c995e092c8d35c8c8eca65793f)), closes [#249](https://github.com/justb81/selbstbehalt/issues/249)
- **ocr:** skip boilerplate before invoice-number label ([#254](https://github.com/justb81/selbstbehalt/issues/254)) ([bc6a64c](https://github.com/justb81/selbstbehalt/commit/bc6a64c4cad3241bd5a06a330e4def75523dc457)), closes [#252](https://github.com/justb81/selbstbehalt/issues/252)
- parse §9-GOZ practice-lab expenses as one Material-/Laborkosten position ([#258](https://github.com/justb81/selbstbehalt/issues/258)) ([4d38b8a](https://github.com/justb81/selbstbehalt/commit/4d38b8af6b07b35ddc477c62a03a77a345b52aaf))

## [1.8.0](https://github.com/justb81/selbstbehalt/compare/v1.7.1...v1.8.0) (2026-07-08)

### Features

- add "Arznei-/Hilfsmittel" position category (Anzahl × Basis) ([#248](https://github.com/justb81/selbstbehalt/issues/248)) ([3b2318c](https://github.com/justb81/selbstbehalt/commit/3b2318ca6c2ca3cc273499387bd0e770f15864fa)), closes [#82](https://github.com/justb81/selbstbehalt/issues/82) [#83](https://github.com/justb81/selbstbehalt/issues/83) [#84](https://github.com/justb81/selbstbehalt/issues/84)
- **frontend:** Selbstbehalt-Ausschöpfung & Einreich-Schwellen-Radar ([#234](https://github.com/justb81/selbstbehalt/issues/234)) ([#246](https://github.com/justb81/selbstbehalt/issues/246)) ([4c92c05](https://github.com/justb81/selbstbehalt/commit/4c92c05f967c5650274f1cbf5f2f076ff174551d))

## [1.7.1](https://github.com/justb81/selbstbehalt/compare/v1.7.0...v1.7.1) (2026-07-08)

### Bug Fixes

- **frontend:** show invoice Person tabs for every insured person ([#244](https://github.com/justb81/selbstbehalt/issues/244)) ([636d3d5](https://github.com/justb81/selbstbehalt/commit/636d3d50872acc2119b71880f5a573e17a0afffb))

## [1.7.0](https://github.com/justb81/selbstbehalt/compare/v1.6.0...v1.7.0) (2026-07-07)

### Features

- **backend:** add positions-based stats aggregation endpoints ([#239](https://github.com/justb81/selbstbehalt/issues/239)) ([#240](https://github.com/justb81/selbstbehalt/issues/240)) ([55ba2ca](https://github.com/justb81/selbstbehalt/commit/55ba2ca36f577cd398757fdf202a7f26e4f25702))
- **frontend:** shared, filterable invoice list on both invoice pages ([#242](https://github.com/justb81/selbstbehalt/issues/242)) ([4399204](https://github.com/justb81/selbstbehalt/commit/43992045641695f0133b0e5886245fc94c8f99e7))

### Bug Fixes

- **gcp:** break BRE streak only when reimbursements exceed the Selbstbehalt ([#241](https://github.com/justb81/selbstbehalt/issues/241)) ([abb8541](https://github.com/justb81/selbstbehalt/commit/abb854190ea3c4be8a59b4694007fe53ea1dc975))

## [1.6.0](https://github.com/justb81/selbstbehalt/compare/v1.5.1...v1.6.0) (2026-07-07)

### Features

- **invoices:** allow stepping back a status transition (delete or edit) ([#233](https://github.com/justb81/selbstbehalt/issues/233)) ([5e8564b](https://github.com/justb81/selbstbehalt/commit/5e8564b2d02afd64aebfce3520dd30e84ac2c053)), closes [#230](https://github.com/justb81/selbstbehalt/issues/230)

### Bug Fixes

- **frontend:** remove unused Steuervorteil (§33 EStG) scaffold from GCP ([#231](https://github.com/justb81/selbstbehalt/issues/231)) ([9ba7697](https://github.com/justb81/selbstbehalt/commit/9ba76978ca6090552026b390556950f60ce302ac)), closes [#64](https://github.com/justb81/selbstbehalt/issues/64)

## [1.5.1](https://github.com/justb81/selbstbehalt/compare/v1.5.0...v1.5.1) (2026-07-07)

### Bug Fixes

- always show the invoice scanner/dropzone ([#228](https://github.com/justb81/selbstbehalt/issues/228)) ([33513eb](https://github.com/justb81/selbstbehalt/commit/33513eb9e0cd5c2161fa466ff4e5c07e901aa88b))

## [1.5.0](https://github.com/justb81/selbstbehalt/compare/v1.4.1...v1.5.0) (2026-07-07)

### Features

- **frontend:** capture beforeinstallprompt to surface an install prompt ([#226](https://github.com/justb81/selbstbehalt/issues/226)) ([5e1c10e](https://github.com/justb81/selbstbehalt/commit/5e1c10ec483d69adba0a4451c56b87b8846a86b5))

## [1.4.1](https://github.com/justb81/selbstbehalt/compare/v1.4.0...v1.4.1) (2026-07-06)

### Bug Fixes

- **zod:** adapt to zod v4 breaking changes ([#222](https://github.com/justb81/selbstbehalt/issues/222)) ([ded2ad7](https://github.com/justb81/selbstbehalt/commit/ded2ad760410b5eb84f60c10ad41e517118e041b))

## [1.4.0](https://github.com/justb81/selbstbehalt/compare/v1.3.0...v1.4.0) (2026-07-04)

### Features

- **medic-invoice-check:** minimize/maximize GOÄ/GOZ positions ([#207](https://github.com/justb81/selbstbehalt/issues/207)) ([#211](https://github.com/justb81/selbstbehalt/issues/211)) ([d49c220](https://github.com/justb81/selbstbehalt/commit/d49c220d2936be49b9d5fbaa9f2b1676312ccd3c))

### Bug Fixes

- **scripts:** fall back to the Wayback Machine when gesetze-im-internet.de is unreachable from CI ([#209](https://github.com/justb81/selbstbehalt/issues/209)) ([8aeda89](https://github.com/justb81/selbstbehalt/commit/8aeda89698ecc8fc3f6e871d61238d8054731b1d))

## [1.3.0](https://github.com/justb81/selbstbehalt/compare/v1.2.0...v1.3.0) (2026-07-02)

### Features

- Cross-promote GOÄ-Wächter demo and GitHub repo; document full rule scope ([#203](https://github.com/justb81/selbstbehalt/issues/203)) ([1436e21](https://github.com/justb81/selbstbehalt/commit/1436e21a546c3d5ff88ab8d9aa233e4bb1cc04fb))

### Bug Fixes

- format and alert ([#201](https://github.com/justb81/selbstbehalt/issues/201)) ([e38770b](https://github.com/justb81/selbstbehalt/commit/e38770b72e1bf2157f3a1ae6d2fc2108df5053b5))

## [1.2.0](https://github.com/justb81/selbstbehalt/compare/v1.1.0...v1.2.0) (2026-07-02)

### Features

- add apps/goae-waechter demo PWA (issue [#170](https://github.com/justb81/selbstbehalt/issues/170)) ([#189](https://github.com/justb81/selbstbehalt/issues/189)) ([933431f](https://github.com/justb81/selbstbehalt/commit/933431fb11f1a1cd89e8268dec512d4de82415f6))
- deploy GOÄ-Wächter to GitHub Pages (issue [#171](https://github.com/justb81/selbstbehalt/issues/171)) ([#191](https://github.com/justb81/selbstbehalt/issues/191)) ([8e2539d](https://github.com/justb81/selbstbehalt/commit/8e2539dd8f4cd9cf2356d4cfba4604693edb7462))
- harden CSP/security headers, add reverse-proxy examples (issue [#31](https://github.com/justb81/selbstbehalt/issues/31)) ([#196](https://github.com/justb81/selbstbehalt/issues/196)) ([33a8c74](https://github.com/justb81/selbstbehalt/commit/33a8c743eb7110f81045ef44560339a693410270))

### Bug Fixes

- copy packages/medic-invoice-check into frontend Docker build ([#192](https://github.com/justb81/selbstbehalt/issues/192)) ([1ca04c0](https://github.com/justb81/selbstbehalt/commit/1ca04c0e0d0806644e49d4b4e08269e51f6a8f88))
- prevent polynomial ReDoS in GOÄ invoice header regexes ([#194](https://github.com/justb81/selbstbehalt/issues/194)) ([7ac25ef](https://github.com/justb81/selbstbehalt/commit/7ac25efc885e1774531c6806cabe07e03efddb5e))

## [1.1.0](https://github.com/justb81/selbstbehalt/compare/v1.0.0...v1.1.0) (2026-07-01)

### Features

- implement /stats Jahresauswertung with year selector and charts ([#28](https://github.com/justb81/selbstbehalt/issues/28)) ([#185](https://github.com/justb81/selbstbehalt/issues/185)) ([551c414](https://github.com/justb81/selbstbehalt/commit/551c414dc570953d4ec292cdb8f4f5c4b7a4831b))

## 1.0.0 (2026-07-01)

### Features

- **release:** adopt release-please for SemVer + GHCR release pipeline ([#181](https://github.com/justb81/selbstbehalt/issues/181)) ([8f18164](https://github.com/justb81/selbstbehalt/commit/8f1816463a9644247c888d1081e73b2d066cff80)), closes [#33](https://github.com/justb81/selbstbehalt/issues/33)

## Changelog

All notable changes to this project are documented in this file, generated
automatically by [release-please](https://github.com/googleapis/release-please)
from [Conventional Commits](https://www.conventionalcommits.org/). See
[`docs/release.md`](docs/release.md) for the release process.
