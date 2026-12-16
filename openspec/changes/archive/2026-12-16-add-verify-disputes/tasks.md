## 1. Build station

- [x] 1.1 Take `.loopfab-build/disputes.md` out of the candidate tree and keep its text; over 16 KiB ends `invalid-candidate`
- [x] 1.2 Carry the text in the candidate record and the published outcome
- [x] 1.3 Tests

## 2. Verify station

- [x] 2.1 Parse and validate disputes against the plan and the previous round
- [x] 2.2 Ruling turn in a fresh session; parse `.loopfab-verify/rulings.md`
- [x] 2.3 `plan-disputed` outcome; test-wrong continues from head plus the frozen tests
- [x] 2.4 Record disputes in the round and the outcome
- [x] 2.5 Tests

## 3. CLI

- [x] 3.1 Record build disputes in the workflow and pass them to verify
- [x] 3.2 Dispute instructions and earlier rulings in verify feedback; `plan-disputed` feedback
- [x] 3.3 `clarify` step in `feature`
- [x] 3.4 Print disputes in `loopfab verify` and status; count them in the summary
- [x] 3.5 Tests

## 4. Docs

- [x] 4.1 CHANGELOG entry
