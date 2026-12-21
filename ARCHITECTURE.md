# Architecture
```mermaid
flowchart LR
 TMS -->|webhook/poll| Agent --> Chat[Customer chat]
 Agent -->|idempotent write| TMS
 Agent --> Console[Ops console]
```
Data: conversation {id, awb, status: open|human|closed, pending, outcome, timeline[]}.

Trade-offs: rules before LLM (predictable, free, weaker language coverage); memory store (simple, lost on restart, move to MongoDB); writes only after YES; failed writes go to a human.
