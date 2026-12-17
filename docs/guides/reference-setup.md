# Reference Landscape - Hardware Setup

_Disclosed on December 16th, 2026_

This guide describes one of our reference landscapes: a region with three availability zones
(`zone-a`, `zone-b`, `zone-c`). Each zone has a leaf-spine layout. The zones are interconnected and
share upstream transit. This information can serve as a blueprint for setting up your own landscape.

> [!IMPORTANT]
> Globally unique identifiers have been removed or anonymized: IPv6 prefixes use the documentation
> range `2001:db8::/32` (RFC 3849), MAC addresses and serial numbers are omitted, and individual OOB
> management IPs are not listed. Zone and rack IDs are anonymized, too.

[[toc]]

## 1. Landscape Overview

```mermaid
---
title: Reference Landscape – Overview
config:
  flowchart:
    curve: basis
---
flowchart TB
    subgraph Region["Region<br/>IPv6 per zone: 2001:db8:&lt;zone&gt;::/48"]
        subgraph ZoneA["Zone <b>zone-a</b><br/>Calico pool: 2001:db8:a::/48"]
            A1["3× mgmt + 2× rtr + 1× console<br/>16× compute (cn)<br/>4× storage (sn)<br/>4+2 inband, 2+2 OOB"]
        end

        subgraph ZoneB["Zone <b>zone-b</b><br/>Calico pool: 2001:db8:b::/48"]
            B1["3× mgmt + 2× rtr + 1× console<br/>16× compute (cn)<br/>4× storage (sn)<br/>4+2 inband, 2+2 OOB"]
        end

        subgraph ZoneC["Zone <b>zone-c</b><br/>Calico pool: 2001:db8:c::/48"]
            C1["3× mgmt + 2× rtr + 1× console<br/>16× compute (cn)<br/>4× storage (sn)<br/>4+2 inband, 2+2 OOB"]
        end

    end

    style Region stroke:#3366cc
    style ZoneA stroke:#cc9900
    style ZoneB stroke:#339933
    style ZoneC stroke:#cc3333
```

The landscape is split into **three independent availability zones**: `zone-a`, `zone-b`, `zone-c`.
After setting up the hardware and networks described here, follow the [Lights-Out to Running
Cluster](./lights-out-to-running-cluster.md) guide to deploy a management cluster in each zone. On
top, the landscape is federated by a shared, region-level API cluster hosted elsewhere with the IaaS
layer installed. It is out of scope of this document to describe the API cluster setup. Each zone
has its own:

* spine/leaf inband fabric (100 GbE),
* spine/leaf OOB fabric,
* management / router / console sub-rack,
* 16 compute + 4 storage servers,
* a dedicated IPv6 `/48` pool for the zone (drawn from a larger block shared by all zones).

## 2. Per-Zone Topology

The figure below omits the OOB network for readability. Each host's BMC has a link to an OOB switch.
All zones use the same physical leaf-spine setup and differ only in names and rack IDs. The diagram
uses `zone-a` as an example.

The figure shows the zone including wiring. All inband-connected servers (compute, storage,
management and router) are dual-homed. For simplicity, the leaf switches are displayed as a
separate box. In reality, the switches are placed top-of-rack (see also the [cabling
pattern](#_4-cabling-pattern)).

```mermaid
---
title: zone-a – Inband fabric and per-rack inventory
config:
  flowchart:
    curve: basis
---
flowchart TB
    subgraph Spines["Inband spines (rack RZ01-1-12)"]
        S21["<b>swi2-zone-a-1</b><br/>AS 4200005001"]
        S22["<b>swi2-zone-a-2</b><br/>AS 4200005002"]
    end

    subgraph Leafs["Inband leafs (top-of-rack, 100&nbsp;GbE)"]
        L1["<b>swi1-zone-a-1</b><br/>RZ01-1-12<br/>AS 4200004001"]
        L2["<b>swi1-zone-a-2</b><br/>RZ01-1-12<br/>AS 4200004002"]
        L3["<b>swi1-zone-a-3</b><br/>RZ01-1-11<br/>AS 4200004003"]
        L4["<b>swi1-zone-a-4</b><br/>RZ01-1-10<br/>AS 4200004004"]
    end

    S21 --- L1 & L2 & L3 & L4
    S22 --- L1 & L2 & L3 & L4

    subgraph Rack112["<b>Rack RZ01-1-12</b> — mgmt / rtr / console"]
        H12["3× mgmt<br/>2× rtr<br/>1× console"]
    end

    subgraph Rack111["<b>Rack RZ01-1-11</b> — compute + storage"]
        H11A["8× cn<br/>2× sn"]
    end

    subgraph Rack110["<b>Rack RZ01-1-10</b> — compute + storage"]
        H10A["8× cn<br/>2× sn"]
    end

    L1 === H12
    L2 === H12
    L3 === H11A
    L4 === H10A
    L3 === H10A
    L4 === H11A

    style S21 stroke:#3366cc
    style S22 stroke:#3366cc
    style L1 stroke:#cc9900
    style L2 stroke:#cc9900
    style L3 stroke:#cc9900
    style L4 stroke:#cc9900
```

Racks used:

| Zone     | Compute + storage racks  | Mgmt / router / console rack |
|----------|--------------------------|------------------------------|
| `zone-a` | `RZ01-1-10`, `RZ01-1-11` | `RZ01-1-12`                  |
| `zone-b` | `RZ01-3-10`, `RZ01-3-11` | `RZ01-3-12`                  |
| `zone-c` | `RZ01-4-7`, `RZ01-4-8`   | `RZ01-4-9`                   |

Each compute + storage rack contains 8 compute + 2 storage servers, plus 1 inband leaf
(top-of-rack). The second listed rack also hosts 1 OOB leaf. Each mgmt/router/console rack also
hosts 2 inband leafs, 2 inband spines, 2 OOB spines and 1 OOB leaf.

## 3. Underlay Fabric

The switch-to-switch links in both the inband and OOB fabrics run **eBGP unnumbered IPv6** in a
classic CLOS pattern. On the inband, compute, storage, mgmt and router servers are dual-homed and
connected via **2 × 100 GbE** to two leaf switches. Every inband-connected server runs FRRouting
(`bgpd`) and peers directly with its leaf switches.

OOB connections to BMCs and switch management interfaces are switched layer 2 connections; these
endpoints do not run BGP. Management nodes have _two additional OOB connections_, separate from
their BMC links, that terminate directly on the OOB spines. On these links, the management nodes
peer with both spines using eBGP.

```mermaid
---
title: Host BGP Underlay – How every server talks to the inband fabric
---
flowchart TB
    subgraph Host["Any server (mgmt / rtr / cn / sn)"]
        direction TB
        LO["loopback lo<br/><b>__PREFIX__1</b> /128"]
        FRR["<b>FRR</b> (BGP underlay)<br/>hostname: &lt;type&gt;-&lt;zone&gt;-&lt;idx&gt"]
        N1["NIC 1<br/>first en* @100&nbsp;GbE"]
        N2["NIC 2<br/>second en* @100&nbsp;GbE"]

        LO --- FRR
        FRR --- N1
        FRR --- N2
    end

    subgraph Fabric["Fabric"]
        direction LR
        L1["<b>leaf-1</b><br/>peer-group FABRIC<br/>remote-as external"]
        L2["<b>leaf-2</b><br/>peer-group FABRIC<br/>remote-as external"]
    end

    N1 ==>|"eBGP unnumbered<br/>IPv6<br/>no global IP on link"| L1
    N2 ==>|"eBGP unnumbered<br/>IPv6<br/>no global IP on link"| L2

    Advertise["Advertises: own host /64 __PREFIX__<br/>route-map OWN_PREFIXES out (as-path ^$)<br/>route-map RM_SET_SRC6 set src __LOOPBACK_IP__"]
    FRR -.-> Advertise

    style Host stroke:#3366cc
    style Fabric stroke:#cc9900
    style LO stroke:#339933
    style FRR stroke:#7733cc
    style N1 stroke:#333333
    style N2 stroke:#333333
    style L1 stroke:#cc9900
    style L2 stroke:#cc9900
    style Advertise stroke:#666666,stroke-dasharray: 5 5
```

Each host has its own private 32-bit BGP ASN, derived from its name. The `router-id` is a unique BGP
speaker identifier in dotted-quad notation. It is not assigned to an interface and does not need to
be routable:

```
AS = 4200000000 + <type-offset>×1000 + <index>
router-id = 10.<type-offset>.0.<index>
loopback  = <host-loopback>/128
```

Type offsets:

| Role                         | type-offset | ASN example |
|------------------------------|:-----------:|-------------|
| Upstream router (`rtr-*`)    | 0           | 4200000001  |
| Management server (`mgmt-*`) | 1           | 4200001001  |
| Compute server (`cn-*`)      | 2           | 4200002001  |
| Storage server (`sn-*`)      | 3           | 4200003001  |
| Inband leaf (`swi1-*`)       | 4           | 4200004001  |
| Inband spine (`swi2-*`)      | 5           | 4200005001  |
| OOB leaf (`swo1-*`)          | 6           | 4200006001  |
| OOB spine (`swo2-*`)         | 7           | 4200007001  |

All peerings are eBGP (`remote-as external`), IPv6 unnumbered, ECMP is enabled on the leafs via `bgp
bestpath as-path multipath-relax`. Each host advertises its assigned `/64` host prefix and applies
`route-map RM_SET_SRC6` to set its loopback as the preferred source address for matching routes
installed in the kernel. Management nodes additionally advertise role-specific external API and
service prefixes.

Only BGP is enabled as a routing protocol - no LACP, no EVPN, no overlays on the underlay.

## 4. Cabling Pattern

All compute, storage, management and router servers are **dual-homed at 100 GbE** across two
inband leafs. Cabling is **active-active at layer 3**: no LACP, no MLAG, the host runs BGP on both
interfaces and advertises its host prefix to both paths.

| Server (role)          | First 100 GbE port               | Second 100 GbE port                                       | BMC (1 GbE)                   |
|------------------------|----------------------------------|-----------------------------------------------------------|-------------------------------|
| Compute `cn-*`         | Own-rack leaf `swi1-<zone>-<N>`  | Peer-rack leaf `swi1-<zone>-<M>` (cross-rack dual-homing) | Zone OOB leaf `swo1-<zone>-*` |
| Storage `sn-*`         | Own-rack leaf `swi1-<zone>-<N>`  | Peer-rack leaf `swi1-<zone>-<M>`                          | Zone OOB leaf `swo1-<zone>-*` |
| Mgmt / `mgmt-*`        | `swi1-<zone>-1` (mgmt sub-rack)  | `swi1-<zone>-2` (mgmt sub-rack)                           | OOB leaf `swo1-<zone>-1`      |
| Router / `rtr-*`       | `swi1-<zone>-1` (mgmt sub-rack)  | `swi1-<zone>-2` (mgmt sub-rack)                           | OOB leaf `swo1-<zone>-1`      |

Not every rack has its own OOB leaf; BMCs connect to one of the zone's OOB leafs.

Leaf/spine cabling:

* Inband leafs `swi1-*` uplink to both inband spines `swi2-<zone>-{1,2}` via 100 GbE.
* OOB leafs `swo1-*` uplink to both OOB spines `swo2-<zone>-{1,2}` via 10 GbE.

### Mgmt Node OOB Links

In addition to their inband links and their BMCs' switched OOB connections, management nodes have
one additional 10 GbE OOB link to each `swo2-<zone>-{1,2}` switch. They peer with both spines via
eBGP, which is required for `FeDHCP` to lease IP addresses to BMCs.

## 5. Upstream

Each zone has two upstream routers (`rtr-<zone>-{1,2}`) located in its management/router/console
rack.

Upstream connectivity from the routers to the internet and peering with the wider out-of-band
network are out of scope and depend on the environment in which the hardware is deployed.

## 6. IP Addressing

* IPv6 underlay: one `/48` per zone, allocated from a larger block. For illustration, in this
  document we use the RFC 3849 documentation range and denote the zones as
    * `2001:db8:a::/48` (`zone-a`)
    * `2001:db8:b::/48` (`zone-b`)
    * `2001:db8:c::/48` (`zone-c`)
* Host addressing: each host has a `/64` prefix; its first address is assigned as the host's `/128`
  loopback.
* Kubernetes service prefix: one `/112` per management cluster.
* Kubernetes pod prefix: one `/112` per node, carved out of that node's host `/64`.
