# loopfab

Loopfab is built for agent-led software development, from specification through implementation, code review, and verification.

## What works today

The CLI drafts specs, offers independent spec review, and builds from a spec or issue. Failed checks go back to the agent for repair. Passing changes land on a local Git branch.

## Development

Requires Node 26 and pnpm 12. With [Volta](https://volta.sh), the pinned Node version is picked up automatically.

```sh
pnpm install
pnpm check
```

See [AGENTS.md](AGENTS.md) for the layout and conventions.

## License

[Apache-2.0](LICENSE)
