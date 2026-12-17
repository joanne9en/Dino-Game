"""Watch the configured Wi-Fi profile without depending on internet access."""
import ipaddress
import subprocess
import sys
import time
from pathlib import Path
from uuid import UUID


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, timeout=45)


def current():
    result = run("nmcli", "-g", "GENERAL.CON-UUID,IP4.GATEWAY", "device", "show", "wlan0")
    if result.returncode:
        return None
    try:
        profile, gateway = result.stdout.strip().splitlines()
        return str(UUID(profile)), str(ipaddress.IPv4Address(gateway))
    except ValueError:
        return None


class Watch:
    def __init__(self, profile, stamp):
        self.profile = profile
        self.stamp = stamp
        self.failed = None
        self.known = None
        self.last = float(stamp.read_text()) if stamp.exists() else -600

    def check(self, now):
        link = current()
        if not link or link[0] != self.profile:
            self.failed = self.known = None
            return
        gateway = link[1]
        ping = run("ping", "-n", "-I", "wlan0", "-c", "2", "-W", "2", gateway)
        if ping.returncode == 0:
            if self.known != link or self.failed is not None:
                print("Gateway reachable")
            self.known = link
            self.failed = None
            return
        if ping.returncode != 1 or link != self.known:
            self.failed = None
            return
        arp = run("arping", "-q", "-I", "wlan0", "-c", "2", "-w", "3", gateway)
        if arp.returncode != 1:
            self.failed = None
            if arp.returncode:
                print("ARP probe error, skipping recovery", arp.stderr.strip())
            return
        if self.failed is None:
            self.failed = now
            print("Gateway ping and ARP failed, observing")
        if now - self.failed < 90 or now - self.last < 600 or current() != link:
            return
        self.stamp.write_text(str(now))
        self.last = now
        self.failed = None
        print("Gateway unreachable for 90s, reactivating Wi-Fi profile")
        result = run("nmcli", "--wait", "35", "connection", "up", "uuid",
                     self.profile, "ifname", "wlan0")
        print("Reactivation status", result.returncode, result.stderr.strip())


if __name__ == "__main__":
    watch = Watch(str(UUID(sys.argv[1])), Path("/run/arcade-wifi/last"))
    while True:
        try:
            watch.check(time.monotonic())
        except (OSError, subprocess.TimeoutExpired) as exc:
            watch.failed = None
            print("Probe error", exc)
        time.sleep(15)
