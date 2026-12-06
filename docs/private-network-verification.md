# Verify a private InfinityKeys connection from a second device

This verifies a Tailscale-only API path without sending a prompt or contacting a model provider. Run it only with your own devices on your private tailnet. It does not require Serve, Funnel, a public hostname, or router port forwarding.

1. On the Mac, run `infinitykeys network-doctor`. For a private-only configuration, expect at least one configured and available Tailscale address and zero non-Tailscale addresses. This is a local configuration check, not proof that a second device can connect.
2. In **Settings → Tailscale Settings**, select only the Mac's Tailscale address and leave the plain LAN option off. Leave the phone dashboard off unless you want to test that feature separately. Note the exact Tailscale IPv4 address and gateway port shown. Review your [tailnet grants](https://tailscale.com/docs/features/access-control/grants/grants-explained) so only your chosen device can reach that port. Do not enable public Funnel.
3. In **Unique Keys**, create an expiring test key with the narrowest available provider and model scope. Do not copy the universal key, which is local-only, or the unrestricted network access key. Move the test key to your other device using your password manager; never paste it into chat.
4. From a terminal on the second device, substitute the Tailscale address and port shown in InfinityKeys, then run:

```bash
base='http://100.64.0.10:8790'  # Example only: use the actual Tailscale IPv4 address and port.
curl --noproxy '*' --max-time 5 --silent --show-error -o /dev/null -w '%{http_code}\n' "${base}/health"
```

A **401** means the network path is reachable and still requires a key. A timeout is not an InfinityKeys authentication result: first check that both devices are connected and that the Mac is listening on the chosen interface. [Tailscale's TCP troubleshooting guide](https://tailscale.com/docs/reference/troubleshooting/network-configuration/tcp-connection-two-devices) can help separate reachability from app configuration.

5. In Bash on the second device, run the authenticated check. The key is read without echo and passed to curl on stdin, not in its command-line arguments. Use the InfinityKeys-generated test key; do not paste a multiline value.

```bash
read -rs -p 'Temporary InfinityKeys unique key: ' key
printf '\n'
if [[ "$key" =~ ^ik-[A-Za-z0-9_-]+$ ]]; then
  printf 'header = "Authorization: Bearer %s"\n' "$key" |
    curl --config - --noproxy '*' --max-time 5 --silent --show-error --fail "${base}/health"
fi
unset key
```

Expect **200** and `{"ok":true}`. Revoke the test key afterward. If you temporarily changed settings, restore them. This confirms private reachability and key authentication only. It does not test phone-dashboard sign-in, model inference, paid routing, or screen sharing.
