# Community WORD pilot

The receiving need is a **word-sized** contribution at the point of hearing:
Discover, the scene library and study labels expose **Fix pronunciation**.
Record and Publish remain separate. Long AI-voice onboarding is not required.
Public wallet/ENS credit must match the signing contributor; language,
dialect/accent and native status are self-declared;
whitelisted learners are eligible too. A saved per-language browser profile
helps with the next word; consent is never remembered as an automatic opt-in.

## Intentional pilot policy

The user chose immediate publication by the short reviewed wallet whitelist,
visibly **unreviewed**, including normal word playback. This differs from the
legacy static manifest's steward-approved-only policy. Every hosted recording
retains its exact scene/language/concept snapshot, immutable sample SHA-256/CID,
credit, dialect, declaration, consent scope and wallet-signed payload hash.
Publishing does not automatically flag anything or close an existing flag.

Thumbs mean **clear and helpful for learning, not whether I like the accent**.
There is one replaceable thumb per wallet per recording, no self-voting, no
self-approval, no vote-created verification or consent. An independent,
operator-configured native language reviewer may approve/reject the exact
recording version; thumbs do not constitute that review. A rejected recording
does not play. Flags remain open until a separate resolution workflow exists.

Word selection mixes hosted candidates with the existing approved static
manifest when available. Reviewed recordings have a stronger weight;
self-declared native status is a weaker preference, never verified status.
Bounded, smoothed clarity feedback affects selection weight. A repeated speaker
gets one-quarter weight and, when another is available, cannot play more than
twice consecutively. This preserves both variety and a real quality preference
rather than forcing equal alternating shares. Learners and different dialects
remain eligible. IPFS bytes must match the retained hash and size before both
publication and playback.
Existing device synthesis and unavailable/error states remain labeled.
Scored sessions cannot record, publish, vote or play these words.

### My Profile → My voice

Connect the publishing wallet. Play its shared word (not **Listen to my
draft**) to the end and open **right ankh → My Profile** or **My notebook**.
The first card shows **Plays**, **Week credits**, **Ommm due** and **Ommm paid**,
with a word/language play count underneath. With multiple voices in
rotation, only the one actually played increments. Stopping halfway does
not count. Repeats and self-listens can count as ordinary playback, never
as evidence of payment or unique learners. Earlier plays cannot be recovered.

* **Completed plays** starts when `word-playback-counts.json` is created
  beside `DLANG_WORD_STORE`. Anonymous `POST /api/words/usage` reports a
  known recording, random per-play ID and completion time, not a listener
  wallet. A lost response can be retried with the same report. Recent IDs
  expire after the retry window; aggregate counts persist. These browser
  reports can be fabricated or lost and must not drive a financial ledger.
* **Week credits** reads only the contributor's signed shared-pool receipts for
  the configured week. No configured week shows a dash, not a financial zero.
* **Ommm due** is zero **from scheduled weeks** only if the confirmed shared
  Base voice contract has no reserved week. A reservation is a pool budget:
  no individual amount is shown before a reviewed allocation is available.
* **Ommm paid** checks both deployed runtimes at a two-block confirmation
  depth. It attributes `VoiceAward` receipts only to their recipient, and
  reconciles award units with that pool's cumulative minted units. The
  receipt links open on BaseScan. An RPC without the required history shows
  unavailable. Payments are weekly, not per-word, and do not include other
  pools, wallet transfers, or the retired pilot token.

Testing ordinary playback does not require enabling rewards, funding a
pool, or signing a transaction.

### Operating the shared voice week (read-only host)

The host uses the shared Base Ommm token and DLang voice pool in
`public/dlang/ommm-deployment.json`, **not** the retired November pilot.
No signing key, top-up, or old `DLANG_VOICE_FUNDING_MANIFEST` is needed.
With the shared WORD store configured, `GET /api/voice-rewards` checks both
runtimes and their wiring, USDC asset, funded/paused/open state, remaining
and reserved units, at one confirmed block. `DLANG_BASE_RPC` may override
the public Base read endpoint. RPC failure is unverified, not unfunded.

1. Without a week ID the service reports whether the pool is ready; even
   a full budget cannot issue credits on its own. Calendar events do not count.
2. The **steward**, separately, schedules a week on the voice pool. Set
   `DLANG_VOICE_WEEK_ID` on the host to that exact lower-case `0x` bytes32
   ID and restart. The chain supplies the dates, not the environment.
3. During the verified active window, eligible contributors enroll their
   own word and matching credit. An independent eligible listener opts into
   signed practice. Start and native audible completion check fresh funding.
   Pages and Render signatures are bound to their actual allowed origin.
4. The single host retains the private `voice-v1-<weekId>.json` journal
   beside `DLANG_WORD_STORE`. Keep it and its backups private and persistent.
   After close the API reports a proportional allocation for steward review;
   this is not a payment. Review before changing the host's week ID. Prior
   journals remain on disk; the profile's paid total spans confirmed weeks.
   Settlement is a separate steward transaction. This service cannot schedule,
   deposit, sign, or settle, and never backfills credits from anonymous plays.

## Hosting and persistence

`server.js` enables the service only with:

* `DLANG_WORD_ORIGIN`: exact hosted HTTPS origin; loopback HTTP for tests.
* `DLANG_WORD_STORE`: explicit absolute JSON path on an **existing, durable**
  operator-owned directory. One service process owns this file; do not run
  replicas against it. Writes are serialized, synced and atomically renamed.
* `DLANG_WORD_REVIEWERS`: optional JSON array of `{id, languages,
  nativeSpeaker:true}` profiles. `id` is a whitelisted reviewer wallet;
  language qualification is an operator decision, not a speaker declaration.
* `DLANG_PUBLIC_ORIGINS`: optional comma-separated extra exact HTTPS origins.
  `https://thejollylama.github.io` (the GitHub Pages copy) is always allowed
  alongside `DLANG_WORD_ORIGIN`.

### GitHub Pages copy

The Pages build (`https://thejollylama.github.io/DLang/`) has no backend, so its
word, calendar and voice-reward calls go to the hosted API at
`https://dlang-stewards.onrender.com` (`public/dlang/api.mjs`). The host answers
`/api/words`, `/api/voice-rewards` and `/api/calendar` with exact-origin CORS
(`services/cors.cjs`): preflights from other origins get 403, and every signed
message still names the site it was signed on. A signature made on Pages says
`Origin: https://thejollylama.github.io` and cannot be replayed from another
site. `GET /api/words/eligibility?address=0x…` answers the roster check without
a signature, so a wallet that is not on the roster learns that before anything
is uploaded. Private conversation stays same-origin and is not offered on Pages.

The server reads the existing `public/dlang/pilot-roster.json` reviewed
snapshot. This grants only scoped WORD contribution eligibility, not general
admin, financial authority or live registry synchronization.
Two-minute, one-use wallet challenges bind origin, action and exact payload.
Publication, flags, feedback and independent review survive a verified store
reload. The registry contains public attribution and wallet associations;
do not put private biographical data in a public voice profile.

The operator approved a 1 GB Render disk at $0.25/month in addition to the
existing $7 instance. It is mounted at `/var/data`; the configured WORD store
is `/var/data/community-words.json`, and the exact origin is
`https://dlang-stewards.onrender.com`. Disks disable zero-downtime deployment
and multi-instance scaling; retain the single-process constraint.
Do not point the store at an ephemeral checkout and claim durable hosting.
If persistent storage is missing or initialization fails, `/api/words` returns 503,
and the UI says drafts remain local. The Pages copy uses the hosted service
above; it cannot persist words by itself. No hosted persistence success is
inferred from a health check.

Audio uses existing `storage.mjs` IPFS uploads and the Decent head's provider
controls. Word audio explicitly selects DecentBusking's existing
`/api/ipfs/submission-upload-url` artist-media route, with its exact signed
artist authorization message. The separate `/api/ipfs/upload-url` mint-owner
route remains unchanged for practice backups. DLang's exact hosted origin
was added to Busking's existing `IPFS_ALLOWED_ORIGINS`, preserving all others;
the existing built service was redeployed without publishing donor code.
This generic artist-media pinning route has its own wallet limits, not the
DLang whitelist; the DLang registry independently enforces the short roster.
No contributor receives the operator's Pinata JWT.
Publishing takes **two signatures**. The unsigned roster check and the
contributor-credit check run first. Signature 1 authorizes the public IPFS
upload, and signature 2 publishes the record that binds the actual CID and
sample hash. The earlier separate eligibility signature was dropped: the server
never required it before publication, and it still accepts it from older pages.
The upload receipt is saved with the local draft. If read-back or publication
fails after the upload, **Publish word** again reuses that receipt (same bytes,
same SHA-256) instead of uploading and signing again; if the record already
exists, it is not published twice. Read-back tries the Pinata gateway first,
then ipfs.io and dweb.link, retrying once on HTTP 429/5xx or a network error,
because public gateways rate-limit fresh content. If final publication fails,
the public upload remains and the UI says so; it never reports a registered
contribution.

Retries refresh the registry before requesting another signature. If the
server saved the word but the response was lost, the same contributor's
matching recording is recovered without a second publication. The displayed
credit, dialect and review status come from the saved record, not subsequently
edited local fields. A CID belonging to another contributor or word is not
claimed as a successful correction. Receipt-storage errors are surfaced;
keep the current draft open if browser storage fails.

Opening the voice studio with a connected wallet runs the live shared-IPFS
health check, and the DecentHead IPFS orb's tooltip mirrors DLang's own storage status
(`IPFS · Decent shared Pinata · ready`). Tapping the orb re-checks, following
DecentBusking's header (`js/components/header.js`, orb click → `/health`).
A bare wallet connection makes no IPFS request.

IPFS Desktop's exact-origin CORS allowlist now includes the hosted DLang origin
with prior origins preserved, following explicit operator restart approval.
Select **My Kubo / IPFS Desktop** in the head's IPFS controls, keep API
`http://127.0.0.1:5001`, then Connect. Local reads use Kubo `cat` so a locally
pinned word need not wait for a public gateway. Allow browser local-network
access if prompted. Desktop must remain running to serve its local node;
one local pin is not a guarantee of permanent network availability.

Real storage acceptance used the already-public wind derivative, not a human
word or private sample, and a disposable fixture signer. Both shared Pinata
and IPFS Desktop pinned and recovered the same 33,061 bytes with CID
`bafkreiehmjeaktlvwi2owo7f4nk5j2hhadai66uwvigqgqolbdqh3ws24i` and SHA-256
`876248054d75b234eb3be5e355d4e8e700c08f7a96aa0d0341cb08e07dda5ae2`.
No fake speaker record, vote, gem reward or AI voice was published.

## Using the trial

1. Open Discover (or a study/library scene), choose a language and touch an
   object. **Fix pronunciation** beside the selected word opens its studio.
2. To report the heard pronunciation, choose **Flag pronunciation in this
   scene** and sign with an eligible wallet. This does not start recording.
3. To contribute, **Record this word**, say only that word, then stop and
   **Listen to my draft**. Recording is explicit and capped at 15 seconds.
4. Enter your matching wallet or Ethereum `.eth` credit and self-declared accent/dialect. Native status is
   optional; whitelisted learners are welcome. Confirm own-voice public CC BY
   consent only if you agree. **Publish word** follows the ① Record ·
   ② Listen · ③ Publish steps and asks for two wallet signatures: the public
   IPFS upload and the exact final record. These are not transactions or
   cloning permissions.
5. The byte-verified recording enters the shared rotation as **UNREVIEWED**.
   Hearing another contributor enables clarity thumbs; your thumb replaces
   your previous one. The small information disclosure explains the limits.

Playback and recording stop for private audio, panel navigation and hidden
tabs. Scored practice prevents contributions. There is no auto microphone
capture or automatic private-voice upload.

## Separate one-week funded reward implementation

The approved voice-reward pilot is a **separate** $1 native Base USDC-backed
Ommm pool for November 16–23, 2026, Monday 00:00 New York to the next Monday,
end exclusive. It uses signed independent audible completions, allows deliberate
repeats, and allocates the fixed 10,000 Ommm inventory proportionally once after
the week. Thumbs affect rotation, not play credits. Existing learning funds and
holders remain untouched. No hosted earning/funding claim is made until the
parent broadcasts and verifies funding and configures the durable service;
unconfigured rewards return explicit 503. See
[Voice-Reward-Pilot.md](Voice-Reward-Pilot.md) for qualification, trusted-browser
limitations, recovery authority and the parent-only deployment/settlement plan.
Sentences, scene observations, call-and-challenge and all-word voice expansion
remain gated future work. Public WORD consent authorizes neither cloning,
provider voice enrollment, all-word synthesis nor call impersonation.

## Reuse decision and acceptance

Consulted DecentCanopy `data/agency-map.json` DecentBusking scoped-upload,
durable-checkpoint and fund-ledger offers; inspected actual donor source,
tests, worktrees, recent commits and current issues/PRs read-only.
Donor checkout HEAD `ab7c1dd` contains extensive **uncommitted changes**,
including the following reference surfaces:

* `js/listens.mjs:createListenController` and `test/listens.test.js`:
  session-bound playback cancellation; no copying of paid preview behavior.
* `discord-bot/jukeloop.js`: completed audible playback and weekly play
  qualification (30 seconds, unsuitable for 0.2–15 second words).
* `discord-bot/weekly-payflow.js`: available-fund proportional budgets;
  `discord-bot/fund-ledger.js` and `payment-ledger.js`: coverage/error and
  exact-unit accounting references. These are not a DLang reward ledger.
* `js/radio-sync.js:sendRadioVote`: play-bound radio votes are not a substitute
  for signed, recording-bound clarity feedback.

Busking's Base USDC/NFT/Discord radio identities, timing, funding and provider
authorization differ from DLang public CC BY word audio and wallet whitelist.
No whole-library/license compatibility is claimed;
the inspected donor checkout has no root tracked LICENSE. No donor code was
copied, extracted, modified or published. Adapted DLang's existing
`audio.mjs` recording/hash/size/stop primitives, `steward.mjs` canonical hashes/
scene snapshots/reviewer eligibility, wallet signer and server conventions.
Built a small nonfinancial WORD registry rather than importing Busking's
paid-play and settlement system.

Receiving acceptance: `test/dlang-community-words.test.cjs` covers immediate
learner publication, retained scene/sample hashes, signed action/context
binding, expiry/replay refusal, durable reload, independent review,
replaceable thumbs, diversity/weights, open flags and unavailable hosting.
`test/dlang-community-words-browser.test.cjs` covers word-sized
recording/publication, attribution, thumbs, interruption and scored guards.
Its Pages-origin acceptance uses Chromium's synthetic microphone with native
MediaRecorder, audio decoding and playback to completion. It exercises wallet
restore and explicit disconnect, header IPFS status, a gateway 429, receipt
reuse after reload, recovery after a lost successful publish response, and
signed admin-calendar publication visible in the public calendar.
Legacy storage/audio and scene/tutorial browser tests cover retained defaults.
Wallets are disposable fixtures; IPFS and hosted endpoints are isolated test
services. This is integration evidence, not a production MetaMask signature
or a real person's public pronunciation submission.
