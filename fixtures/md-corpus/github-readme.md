<p align="center">
  <img src="./docs/assets/banner.png" alt="Project banner" width="600">
</p>

# widget-kit

[![CI](https://github.com/example/widget-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/example/widget-kit/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/widget-kit.svg)](https://www.npmjs.com/package/widget-kit)

A tiny toolkit for building widgets.

> [!NOTE]
> Requires Node 22 or later.

## Installation

```bash
npm install widget-kit
```

## Usage

```js
import { createWidget } from 'widget-kit';

const w = createWidget({ size: 'small' });
```

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `size` | `string` | `"medium"` | Widget size |
| `theme` | `string` | `"auto"` | Color theme |

<details>
<summary><b>Advanced configuration</b></summary>

See [docs/advanced.md](docs/advanced.md).

</details>

## Contributing

1. Fork the repo
2. Create a branch: `git checkout -b feature/thing`
3. Open a pull request

See [CONTRIBUTING.md](./CONTRIBUTING.md) and the [license](LICENSE).

---

Made with care. © 2026
