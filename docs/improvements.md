# Improvement backlog

This is a short list of agreed improvement ideas. It is intentionally separate
from the behavioural specifications: an item here is not implemented, promised,
or enabled until it is moved into the relevant specification.

## AIS presentation

- **AIS type 40–49 — High-speed craft**
  - Present these vessels as `High-speed craft` rather than the generic
    `Powerboat` label.
  - Use a dedicated fast-craft icon and a commercial/service map colour.
  - Collision thresholds already classify this range as `commercial`; this item
    concerns only the GUI representation.

## Data transfer and tablet power

- **Incremental AIS target updates**
  - Send a complete target snapshot when the Dash page opens or reconnects,
    then send only targets that changed and IDs of targets that disappeared.
  - Keep collision risks, proximity warnings and shared alerts timely; do not
    delay safety updates to reduce traffic.
  - Use a generation and revision to detect missed updates and request a full
    snapshot when the client falls out of sync.
  - Measure transferred bytes and tablet rendering work against the current
    one-second `/rotevista-dashboard` full-frame polling before and after the
    change.

## Process

- Add an item only after it has been discussed and agreed as worth evaluating.
- Move an item into the appropriate specification before implementation; remove
  it from this backlog only when the behaviour is implemented and verified.
- Keep each item small, concrete and independent where possible.
