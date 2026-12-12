# Security Policy

## Reporting a vulnerability

Please do not report security problems in public issues, pull requests or discussions.

Report them privately through GitHub: open the [Security tab](https://github.com/nebulis-app/nebulis/security) and choose **Report a vulnerability**, or go straight to the [report form](https://github.com/nebulis-app/nebulis/security/advisories/new).

Include as much of this as you can:

- The Nebulis version, and how you run it (Docker, macOS or Windows)
- Steps to reproduce the problem
- What an attacker could do with it
- Logs or screenshots, with passwords, tokens and location details removed

You will get a reply on the report itself. Please give us a chance to release a fix before you share the details publicly.

## Supported versions

Security fixes go into the next release. Only the latest release is supported, so please update before reporting.

## Running Nebulis safely

Nebulis serves plain HTTP and is meant for your home network. Do not expose it directly to the internet. For remote access, use a VPN or a reverse proxy that adds HTTPS.

Create a user account after installing. A new install with no users accepts every request.
