---
name: threat-model
description: Trace untrusted input through a change to payment code. Use when a diff touches request handling, amounts, refunds or webhooks.
---

# Threat model

1. List the inputs the change reads from outside the service: request bodies,
   webhook payloads, headers, queue messages.
2. Follow each one to where it is stored, charged or refunded.
3. Report a finding where an input reaches that point without a check of its
   signature, its owner or its amount. Name the input and the line.
