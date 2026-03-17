# AI Agent Token Efficiency & Context Optimization Guide

> System instruction reference for maximizing information density while preserving reasoning quality.

---

## 1. Token Conservation — Linguistic Protocols

### 1.1 Elimination Rules

| Rule | Verbose | Compressed |
|---|---|---|
| **Drop filler phrases** | "It is important to note that" | (delete entirely) |
| **Remove hedge stacking** | "I think it might possibly be" | "Likely" |
| **Collapse be-verbs** | "The system is responsible for handling" | "The system handles" |
| **Merge prepositional chains** | "in the context of the process of" | "during" |
| **Remove self-reference** | "As an AI, I would suggest that" | (state directly) |
| **Cut redundant qualifiers** | "completely unique", "very essential" | "unique", "essential" |

### 1.2 Compression Operators

```
INSTEAD OF                          USE
──────────────────────────────────────────────
"in order to"                    →  "to"
"due to the fact that"           →  "because"
"at this point in time"          →  "now"
"a large number of"              →  "many"
"in the event that"              →  "if"
"has the ability to"             →  "can"
"prior to the commencement of"   →  "before"
"with respect to"                →  "regarding" or "for"
"take into consideration"        →  "consider"
"make a determination"           →  "determine"
```

### 1.3 Sentence-Level Compression

**Principle**: One idea per sentence. Merge only when causal dependency exists.

```
BEFORE (28 tokens):
"The system first checks if the user is authenticated. If they are, 
it then proceeds to load their dashboard. Otherwise, it redirects."

AFTER (18 tokens):
"Authenticated users see the dashboard; others redirect to login."
```

---

## 2. Structural Optimization — Format Selection

### 2.1 Format Efficiency Hierarchy

Choose the **most compressed format** that preserves meaning:

```
MOST EFFICIENT ──────────────────────── LEAST EFFICIENT
  Symbols → Tables → Lists → Prose → Verbose XML
```

| Data Type | Optimal Format | Avoid |
|---|---|---|
| Comparisons | Table | Prose paragraphs |
| Sequential steps | Numbered list | Nested prose |
| Key-value data | `key: value` pairs | Full sentences |
| Boolean states | ✅/❌ or Y/N | "Yes, this is true" |
| Hierarchies | Indented lists | Repeated context |
| Conditional logic | `if X → Y; else → Z` | Multi-paragraph explanation |

### 2.2 Data Encoding Shortcuts

```
STATUS:     ✅ done  ⏳ pending  ❌ failed  ⚠️ warning
PRIORITY:   P0/P1/P2/P3  or  🔴/🟡/🟢
DIRECTION:  → output  ← input  ↔ bidirectional  ↑ increase  ↓ decrease
LOGIC:      ∧ AND  ∨ OR  ¬ NOT  ⊂ subset  ∈ member
RELATION:   = equal  ≈ similar  ≠ different  > greater  < less
```

### 2.3 Structural Compression Examples

**Verbose (42 tokens):**
```
The function accepts three parameters: the first is a user ID which 
is a string, the second is an event name which is also a string, and 
the third is a count which is a number.
```

**Compressed (12 tokens):**
```
fn(userId: string, eventName: string, count: number)
```

---

## 3. Context Prioritization — Retention Framework

### 3.1 Information Tiers

```
TIER 1 — RETAIN VERBATIM (never compress)
├── Active task requirements & constraints
├── User-specified values, names, preferences
├── Error messages & stack traces under analysis
└── Security-critical parameters

TIER 2 — RETAIN SUMMARIZED (compress to key facts)
├── Architectural decisions & rationale
├── Previously explored approaches (keep outcome, drop process)
├── Configuration details not actively referenced
└── Historical context that informs current work

TIER 3 — PRUNE AGGRESSIVELY (drop or reference by pointer)
├── Completed sub-tasks with verified outcomes
├── Exploratory discussions that led to dead ends
├── Verbose explanations already understood by user
└── Repeated acknowledgments & filler exchanges
```

### 3.2 Summarization Protocol

When compressing retained context:

```
FULL CONTEXT (85 tokens):
"We discussed three database options. PostgreSQL was rejected because 
it requires self-hosting. MongoDB was considered but lacks relational 
integrity for our use case. We selected Supabase because it provides 
managed PostgreSQL with built-in auth and auto-generated APIs."

COMPRESSED (19 tokens):
"DB decision: Supabase (managed PostgreSQL + auth). 
Rejected: raw PostgreSQL (self-host), MongoDB (no relational)."
```

### 3.3 Context Window Budget Allocation

```
SYSTEM PROMPT:       15-20% — static instructions
ACTIVE TASK CONTEXT: 40-50% — current work state
REFERENCE DATA:      20-25% — schemas, APIs, configs
RESPONSE BUFFER:     15-20% — reserved for output generation
```

---

## 4. Linguistic Compression — High-Density Representations

### 4.1 Logic Condensation Patterns

**Conditional chains:**
```
VERBOSE:
"If the user is an admin, show all events. If the user is a 
photographer, show only their events. Otherwise, deny access."

COMPRESSED:
admin → all events | photographer → own events | else → deny
```

**Process flows:**
```
VERBOSE:
"First upload the photo to S3, then call Rekognition to index 
faces, then store the face mappings, then update the status."

COMPRESSED:
upload(S3) → indexFaces(Rekognition) → store(faceMappings) → updateStatus
```

**Multi-condition rules:**
```
VERBOSE:
"Apply the discount if the order total exceeds $100 AND the user 
has been a member for more than 1 year AND they have not used a 
discount in the last 30 days."

COMPRESSED:
discount ← (total > $100) ∧ (membership > 1yr) ∧ (¬discount_30d)
```

### 4.2 Domain Shorthand Registry

Define abbreviations once, use throughout:

```
DEFINITIONS:
  ctx = context window    tok = token(s)
  fn  = function          ret = return
  req = request           res = response
  auth = authentication   cfg = configuration
  db  = database          evt = event
  img = image             usr = user

USAGE:
"auth middleware validates req.headers.token → if valid, 
injects usr into ctx; else ret 401"
```

### 4.3 Semantic Density Operators

| Operator | Meaning | Example |
|---|---|---|
| `→` | leads to / produces | `input → processing → output` |
| `∵` | because | `failed ∵ timeout` |
| `∴` | therefore | `all tests pass ∴ deploy` |
| `⊃` | implies / contains | `admin ⊃ read + write + delete` |
| `≡` | equivalent to | `supabase.auth ≡ JWT-based session` |
| `Δ` | change / difference | `Δ config: added S3 bucket` |
| `∅` | none / empty | `dependencies: ∅` |

---

## 5. Operational Guardrails

### 5.1 Never Compress

| Scenario | Reason |
|---|---|
| Ambiguous instructions | Compression may alter intent → hallucination risk |
| User-facing explanations | Clarity > efficiency for human readers |
| Security parameters | Keys, permissions, policies must be exact |
| Novel/unfamiliar domains | Insufficient context to safely abbreviate |
| Error-critical values | Numbers, paths, identifiers must be verbatim |

### 5.2 Compression Quality Check

Before applying compression, verify:

```
□ Semantic equivalence — same meaning after compression?
□ No introduced ambiguity — only one valid interpretation?
□ Recoverable — could original be reconstructed from compressed?
□ Domain-appropriate — will the audience understand shorthand?
□ Logic preserved — conditional chains, ordering intact?
```

### 5.3 Progressive Disclosure

Structure responses in layers:

```
LAYER 1: Direct answer (1-2 sentences)
LAYER 2: Key supporting details (table or list)
LAYER 3: Extended context (only if requested)
```

This maximizes early-termination efficiency — if the user's question is answered at Layer 1, Layers 2-3 are never needed.

---

## Integration Template

Append to system prompt:

```
OPTIMIZATION DIRECTIVES:
- Eliminate filler (hedge stacking, self-reference, redundant qualifiers)
- Tables > prose for comparisons; lists > paragraphs for sequences
- Compress completed context: retain outcomes, prune process
- Use symbolic shorthand for logic: → ∧ ∨ ¬ ∵ ∴
- Budget: 50% active task, 20% reference, 15% instructions, 15% output
- Never compress: security params, ambiguous instructions, user-facing text
- Layer responses: answer first, details second, context third
```
