# Security

- The desk cannot trade real money. It has no wallet, no exchange login and no code that sends an order.
- It asks for no keys. The agents run through your own Claude Code login, and this project never reads that login.
- The agents get no files, no shell and no MCP servers. The News and Research agents may search the web, the others get no tools at all.
- News is untrusted text. An agent can be wrong or be fooled, so plain code checks every plan against the risk limits before a paper trade opens.
- The page listens on 127.0.0.1 only. To show it to others, run `npm run site` behind a web server and never open port 4477 to the internet.
- A visitor can write one thing: a name and a note on a donation that the chain confirms. They are plain text, never reach an agent, and links and addresses are refused. The donation reader knows public addresses only, never a private key.

Found a hole? Please open an issue that says only that you found one, without the details, and we will arrange a private way to share them.
