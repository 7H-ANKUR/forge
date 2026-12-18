# Safety

## Experimental status

**FORGE** is active preview developer software. It has not undergone a formal third-party security audit and must not be treated as hardened for untrusted multi-tenant production workloads.

The application can execute model-generated commands and tool calls, load third-party plugins and agent skills, and access local workspaces, processes, configured credentials, and network endpoints you permit. Incorrect model output, misconfiguration, malicious prompts, or untrusted plugins may modify or delete files or trigger unintended actions.

## Sandbox and approval limitations

Sandboxing, approval prompts, OS credential storage, and workspace permission controls reduce risk, but they do not guarantee absolute isolation.

Do not rely on FORGE as the sole security boundary for untrusted code or hostile inputs.

## Responsible use

- Run FORGE with the least filesystem and OS privileges required for your task.
- Prefer a disposable virtual machine, container, or isolated working directory when experimenting with untrusted repositories or scripts.
- Maintain backups or version control commits before letting automated agents modify important files.
- Keep API keys inside OS-backed credential storage and never commit `.env` or secret files.
- Review third-party plugins, skills, MCP servers, and proposed shell commands before approval.

## No warranty or liability

Use FORGE at your own risk. The software is provided without warranty under the [MIT License](LICENSE). To the maximum extent permitted by applicable law, the authors and copyright holders are not liable for damage to computers, loss or disclosure of data or files, or other harm arising from use of the software.
