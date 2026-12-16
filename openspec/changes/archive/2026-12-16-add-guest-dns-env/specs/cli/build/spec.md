## MODIFIED Requirements

### Requirement: Run one build turn from an issue file

The command SHALL decode the issue with only its file name, use `HEAD` as the base and the Git identity as the commit author, and run one build. The agent VM SHALL allow only the base URL's host and port, bind the API key to that host, and use `--dns`, or else `LOOPFAB_DNS`, as its resolver when either is set, with rebind protection off only when `--dns-allow-private` is given or `LOOPFAB_DNS_ALLOW_PRIVATE` is `true`. The check image SHALL default to the agent image.

#### Scenario: Issue in a subfolder

- **GIVEN** `issues/fix-widget.md` with no frontmatter ID
- **WHEN** the user runs `loopfab build issues/fix-widget.md`
- **THEN** the work item ID is `fix-widget`

#### Scenario: API key reaches only the API host

- **WHEN** the command builds the agent VM for `https://api.example/v1`
- **THEN** the VM allows only `api.example:443` and binds the key to `api.example`

#### Scenario: Resolver from the environment

- **GIVEN** `LOOPFAB_DNS=100.100.100.100` and `LOOPFAB_DNS_ALLOW_PRIVATE=true`
- **WHEN** the user runs the command without `--dns`
- **THEN** the agent VM resolves names through `100.100.100.100` with rebind protection off

#### Scenario: Flag wins over the environment

- **GIVEN** `LOOPFAB_DNS=100.100.100.100`
- **WHEN** the user passes `--dns 10.0.0.53`
- **THEN** the agent VM resolves names through `10.0.0.53`
