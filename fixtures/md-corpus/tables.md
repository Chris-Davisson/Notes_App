# Tables

Aligned, with every alignment:

| Name     | Left | Center | Right |
| -------- | :--- | :----: | ----: |
| alpha    | a    |   b    |     c |
| beta     | *em* | `code` |  1.50 |

Unaligned, the way agents usually write them:

|Key|Value|
|---|---|
|timeout|30 s|
|retries|3|
|path|`C:\temp\x`|

No outer pipes:

Header A | Header B
--- | ---
one | two
three | **four**

Escaped pipe and empty cells:

| Expression | Meaning |
| --- | --- |
| `a \| b` | either |
| | empty first cell |
| [link](./docs/table.md) | |

A paragraph after the last table.
