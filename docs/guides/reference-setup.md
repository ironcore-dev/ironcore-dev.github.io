# Reference Landscape - Hardware Setup

_Disclosed on December 4th, 2026_

This guide describes one of our reference landscapes: a region with three availability zones (zone-a,
zone-b, zone-c). Each zone has a leaf-spine layout, the zones, are interconnected and share upstream
transit. This information can serve as a blueprint for setting up your own landscape.

> [!IMPORTANT]
> Globally-unique identifiers have been removed or anonymized: IPv6 prefixes use the documentation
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
        direction LR

        subgraph ZoneA["Zone <b>zone-a</b><br/>Calico pool: 2001:db8:a::/48"]
            A1["3× mgmt + 2× rtr + 1× console<br/>16× compute (cn)<br/>4× storage (sn)<br/>4× jn + 32× JBOD<br/>4× AI (NVIDIA B200)<br/>8+2 inband leafs/spines<br/>3+2 OOB leafs/spines<br/>1× NVIDIA SN5600"]
        end

        subgraph ZoneB["Zone <b>zone-b</b><br/>Calico pool: 2001:db8:b::/48"]
            B1["3× mgmt + 2× rtr + 1× console<br/>16× compute (cn)<br/>4× storage (sn)<br/>4+2 inband, 2+2 OOB"]
        end

        subgraph ZoneC["Zone <b>zone-c</b><br/>Calico pool: 2001:db8:c::/48"]
            C1["3× mgmt + 2× rtr + 1× console<br/>16× compute (cn)<br/>4× storage (sn)<br/>4+2 inband, 2+2 OOB"]
        end

        subgraph Shared["Shared site rack RZ01-2-6"]
            D1["2× border leaf / 3× border spine<br/>2× transit leaf<br/>2× OOB core + 4× OOB upstream<br/>→ corporate WAN"]
        end
    end

    ZoneA <-->|"metalnet / apinet / rtr"| Shared
    ZoneB <-->|"metalnet / apinet / rtr"| Shared
    ZoneC <-->|"metalnet / apinet / rtr"| Shared

    style Region stroke:#3366cc
    style ZoneA stroke:#cc9900
    style ZoneB stroke:#339933
    style ZoneC stroke:#cc3333
    style Shared stroke:#7733cc
```

The landscape is split into **three independent availability zones**: `zone-a`, `zone-b`, `zone-c`.
Each zone is set up as described in the [Lights-Out to Running Cluster](./lights-out-to-running-cluster.md)
guide. On top, the landscape is federated by a shared, region-level API cluster hosted elsewhere with installed
IaaS layer. It is out of scope of this document to describe the API cluster setup. Each zone has its
own:

* spine/leaf inband fabric (Edgecore AS7726-32X, 100GbE),
* spine/leaf OOB fabric (Edgecore AS4625-54T leafs + AS5835-54X spines),
* management / router / console sub-rack,
* 16 compute + 4 storage servers,
* a dedicated IPv6 /48 pool for the zone (drawn from a larger block shared by all zones).

Shared **site infrastructure** (border/transit fabric and OOB core) provides upstream connectivity
for the zones (see [§5 Upstream](#_5-upstream)).

### Additional `zone-a` equipment

* **4 AI GPU servers** (NVIDIA HGX B200, 10U each),
* a dedicated **NVIDIA SN5600** Spectrum-X backend switch for the AI/RDMA fabric,
* **32 JBOD shelves + 4 storage heads** in two dedicated racks.

## 2. Per-Zone Topology

The figures below omit the OOB network for readability. Each host's BMC has a link to a OOB switch.

### `zone-a` (Extended Zone, incl. Storage Racks + AI)

The figure below shows the physical leaf-spine setup of the zone including wiring. Note that some
functions are dual-homed (compute, AI, management). For simplicity, the leaf switches are displayed
as a separate box. In reality, the switches are placed top-of-rack (see also the [cabling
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
        S21["<b>swi2-zone-a-1</b><br/>Edgecore AS7726-32X<br/>AS 4200005001"]
        S22["<b>swi2-zone-a-2</b><br/>Edgecore AS7726-32X<br/>AS 4200005002"]
    end

    subgraph Leafs["Inband leafs (top-of-rack, Edgecore AS7726-32X, 100&nbsp;GbE)"]
        L1["<b>swi1-zone-a-1</b><br/>RZ01-1-12<br/>AS 4200004001"]
        L2["<b>swi1-zone-a-2</b><br/>RZ01-1-12<br/>AS 4200004002"]
        L3["<b>swi1-zone-a-3</b><br/>RZ01-1-11<br/>AS 4200004003"]
        L4["<b>swi1-zone-a-4</b><br/>RZ01-1-10<br/>AS 4200004004"]
        L5["<b>swi1-zone-a-5</b><br/>RZ01-2-5<br/>AS 4200004005"]
        L6["<b>swi1-zone-a-6</b><br/>RZ01-2-6<br/>AS 4200004006"]
        L7["<b>swi1-zone-a-7</b><br/>RZ01-1-8<br/>AS 4200004007"]
        L8["<b>swi1-zone-a-8</b><br/>RZ01-1-9<br/>AS 4200004008"]
    end

    S21 --- L1 & L2 & L3 & L4 & L5 & L6 & L7 & L8
    S22 --- L1 & L2 & L3 & L4 & L5 & L6 & L7 & L8

    subgraph Rack112["<b>Rack RZ01-1-12</b> — mgmt / rtr / console"]
        H12["3× mgmt (AS-2015CS-TNR)<br/>2× rtr (AS-2015CS-TNR)<br/>1× console (Avocent)"]
    end

    subgraph Rack111["<b>Rack RZ01-1-11</b> — compute + storage"]
        H11A["8× cn (SYS-222H-TN)<br/>2× sn (AS-2115HS-TNR)"]
    end

    subgraph Rack110["<b>Rack RZ01-1-10</b> — compute + storage"]
        H10A["8× cn (SYS-222H-TN)<br/>2× sn (AS-2115HS-TNR)"]
    end

    subgraph Rack18["<b>Rack RZ01-1-8</b> — storage heads + JBOD shelves"]
        direction TB
        JN18A["<b>jn-zone-a-1</b><br/>AS-2015CS-TNR (Storage Head)"]
        JN18B["<b>jn-zone-a-2</b><br/>AS-2015CS-TNR (Storage Head)"]
        JB18A["8× jbod (SC826B 12-drive)<br/>SAS chain of jn-zone-a-1"]
        JB18B["8× jbod (SC826B 12-drive)<br/>SAS chain of jn-zone-a-2"]
        JN18A == SAS ==> JB18A
        JN18B == SAS ==> JB18B
    end

    subgraph Rack19["<b>Rack RZ01-1-9</b> — storage heads + JBOD shelves"]
        direction TB
        JN19A["<b>jn-zone-a-3</b><br/>AS-2015CS-TNR (Storage Head)"]
        JN19B["<b>jn-zone-a-4</b><br/>AS-2015CS-TNR (Storage Head)"]
        JB19A["8× jbod (SC826B 12-drive)<br/>SAS chain of jn-zone-a-3"]
        JB19B["8× jbod (SC826B 12-drive)<br/>SAS chain of jn-zone-a-4"]
        JN19A == SAS ==> JB19A
        JN19B == SAS ==> JB19B
    end

    subgraph Rack25["<b>Rack RZ01-2-5</b> — AI"]
        H25["1× ai (SYS-A22GA-NBRT / NVIDIA B200)<br/><i>ai-2</i>"]
    end

    subgraph Rack26["<b>Rack RZ01-2-6</b> — shared site rack"]
        H26["swai-zone-a-1 NVIDIA SN5600<br/>(AI backend fabric)"]
    end

    subgraph Rack24["<b>RZ01-2-4 / -7 / -8</b> — AI"]
        H24["1× ai each (SYS-A22GA-NBRT / NVIDIA B200)<br/><i>(ai-1 in 2-4 · ai-4 in 2-7 · ai-3 in 2-8)</i>"]
    end

    L1 === H12
    L2 === H12
    L3 === H11A
    L4 === H10A
    L3 === H10A
    L4 === H11A
    L5 === H25
    L5 === H24
    L6 === H25
    L6 === H24
    H26 -. "RDMA" .- H25
    H26 -. "RDMA" .- H24
    L7 === JN18A
    L7 === JN18B
    L8 === JN19A
    L8 === JN19B

    style S21 stroke:#3366cc
    style S22 stroke:#3366cc
    style L1 stroke:#cc9900
    style L2 stroke:#cc9900
    style L3 stroke:#cc9900
    style L4 stroke:#cc9900
    style L5 stroke:#cc9900
    style L6 stroke:#cc9900
    style L7 stroke:#cc9900
    style L8 stroke:#cc9900
```

Racks used:

* `RZ01-1-8`, `RZ01-1-9` - 16 JBOD shelves + 2 storage heads each (`jbod-*` and `jn-*`), 1 inband
  leaf (top-of-rack).
* `RZ01-1-10`, `RZ01-1-11` - 8 compute + 2 storage servers each, plus 1 inband leaf (top-of-rack);
  `RZ01-1-11` also hosts 1 OOB leaf.
* `RZ01-1-12` - zone mgmt/rtr/console sub-rack; also hosts 2 inband leafs, 2 inband spines, 2 OOB
  spines, 1 OOB leaf.
* `RZ01-2-4`, `RZ01-2-5`, `RZ01-2-7`, `RZ01-2-8` - one NVIDIA GPU server each (zone-a's 4 AI
  systems); `RZ01-2-5` also hosts 1 inband leaf and 1 OOB leaf.
* `RZ01-2-6` - shared site rack; also hosts the AI-fabric switch `swai-zone-a-1` and one more inband
  leaf.

### `zone-b` & `zone-c`

The other two zones are simpler, because they neither host AI nodes nor JBOD storage. Only zone-b is
shown below because zone-c is identical (with respectively adjusted names, etc.).

```mermaid
---
title: zone-b – Inband fabric and per-rack inventory
config:
  flowchart:
    curve: basis
---
flowchart TB
    subgraph Spines["Inband spines (rack RZ01-3-12)"]
        S21["<b>swi2-zone-b-1</b><br/>Edgecore AS7726-32X<br/>AS 4200005001"]
        S22["<b>swi2-zone-b-2</b><br/>Edgecore AS7726-32X<br/>AS 4200005002"]
    end

    subgraph Leafs["Inband leafs (Edgecore AS7726-32X, 100&nbsp;GbE)"]
        L1["<b>swi1-zone-b-1</b><br/>RZ01-3-12<br/>AS 4200004001"]
        L2["<b>swi1-zone-b-2</b><br/>RZ01-3-12<br/>AS 4200004002"]
        L3["<b>swi1-zone-b-3</b><br/>RZ01-3-11<br/>AS 4200004003"]
        L4["<b>swi1-zone-b-4</b><br/>RZ01-3-10<br/>AS 4200004004"]
    end

    S21 --- L1 & L2 & L3 & L4
    S22 --- L1 & L2 & L3 & L4

    subgraph Rack312["<b>Rack RZ01-3-12</b> — mgmt / rtr / console"]
        H12["3× mgmt (AS-2015CS-TNR)<br/>2× rtr (AS-2015CS-TNR)<br/>1× console (Avocent)"]
    end

    subgraph Rack311["<b>Rack RZ01-3-11</b> — compute + storage"]
        H11A["8× cn (SYS-222H-TN)<br/>2× sn (AS-2115HS-TNR)"]
    end

    subgraph Rack310["<b>Rack RZ01-3-10</b> — compute + storage"]
        H10A["8× cn (SYS-222H-TN)<br/>2× sn (AS-2115HS-TNR)"]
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

Racks used (zone-b):

* `RZ01-3-10`, `RZ01-3-11` - 8 compute + 2 storage servers each, plus 1 inband leaf (top-of-rack);
  `RZ01-3-11` also hosts 1 OOB leaf.
* `RZ01-3-12` - zone mgmt/rtr/console sub-rack; also hosts 2 inband leafs, 2 inband spines, 2 OOB
  spines, 1 OOB leaf.

Racks used (zone-c):

* `RZ01-4-7`, `RZ01-4-8` - 8 compute + 2 storage servers each, plus 1 inband leaf (top-of-rack);
  `RZ01-4-8` also hosts 1 OOB leaf.
* `RZ01-4-9` - zone mgmt/rtr/console sub-rack; also hosts 2 inband leafs, 2 inband spines, 2 OOB
  spines, 1 OOB leaf.

## 3. Underlay Fabric

Both inband and OOB fabric run **eBGP unnumbered IPv6** in a classic CLOS pattern.
On the inband, compute, storage, mgmt, router and AI servers are dual-homed and connected via **2 x
100 GbE** to two leaf switches. Storage heads are single-attached, and JBOD shelves have no network
interfaces at all. Every attached host runs FRRouting (bgpd) and peers with its leaf switches
directly.

```mermaid
---
title: Host BGP Underlay – How every server talks to the fabric
---
flowchart TB
    subgraph Host["Any server (mgmt / cn / sn / ai)"]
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

    N1 ==>|"eBGP unnumbered<br/>IPv6<br/>no IP on link"| L1
    N2 ==>|"eBGP unnumbered<br/>IPv6<br/>no IP on link"| L2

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

Each host has its own private 32-bit BGP ASN, derived from its name:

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
| Storage head (`jn-*`)        | 8           | 4200008001  |
| AI / GPU server (`ai-*`)     | 9           | 4200009001  |

All peerings are eBGP (`remote-as external`), IPv6 unnumbered, ECMP is enabled on the leafs via `bgp
bestpath as-path multipath-relax`. Each host advertises its assigned `/64` host prefix and applies
`route-map RM_SET_SRC6` to set the loopback as BGP next-hop source. Management nodes additionally
advertise role-specific external API and service prefixes.

Only BGP is enabled as a routing protocol - no LACP, no EVPN, no overlays on the underlay.

## 4. Cabling Pattern

All compute/storage/mgmt servers are **dual-homed at 100 GbE** across two inband leafs. Cabling is
**active-active at layer 3**: no LACP, no MLAG, the host runs BGP on both interfaces and advertises
its host prefix to both paths.

| Server (role)          | First 100G port                  | Second 100G port                       | BMC (1 GbE)             |
|------------------------|----------------------------------|----------------------------------------|-------------------------|
| Compute `cn-*`         | Own-rack leaf `swi1-<zone>-<N>`  | Peer-rack leaf `swi1-<zone>-<M>` (cross-rack dual-homing) | Zone OOB leaf `swo1-<zone>-*` |
| Storage `sn-*`         | Own-rack leaf `swi1-<zone>-<N>`  | Peer-rack leaf `swi1-<zone>-<M>`       | Zone OOB leaf `swo1-<zone>-*` |
| Mgmt / `mgmt-*`        | `swi1-<zone>-1` (mgmt sub-rack)  | `swi1-<zone>-2` (mgmt sub-rack)        | OOB leaf `swo1-<zone>-1` |
| Router / `rtr-*`       | `swi1-<zone>-1` (mgmt sub-rack)  | `swi1-<zone>-2` (mgmt sub-rack)        | OOB leaf `swo1-<zone>-1` |
| Storage head / `jn-*`  | Own-rack leaf `swi1-<zone>-<N>`  | *(single-attached)*                    | Zone OOB leaf `swo1-<zone>-*` |
| AI server / `ai-*`     | `swi1-zone-a-5`                  | `swi1-zone-a-6` + AI fabric (SN5600)   | OOB leaf `swo1-zone-a-3` |
| JBOD shelf / `jbod-*`  | –                                | –                                      | –                       |

Not every rack has its own OOB leaf; BMCs connect to one of the zone's OOB leafs.

**JBOD shelves (`jbod-*`) are pure SAS (Serial Attached SCSI).** They have no network interfaces at
all - each shelf is chained via SAS to its storage head (`jn-*`), 8 shelves per head, in the same
rack. All network traffic between JBODs and the rest of the world flows through the head server.
The four `jn-zone-a-N` heads are split 2+2 across `RZ01-1-8` (jn-1, jn-2) and `RZ01-1-9` (jn-3,
jn-4), each head driving 8 local JBOD shelves.

Leaf/spine cabling:

* Inband leafs `swi1-*` uplink to both inband spines `swi2-<zone>-{1,2}` via 100 GbE.
* OOB leafs `swo1-*` uplink to both OOB spines `swo2-<zone>-{1,2}` via 10 GbE.
* AI servers are dual-homed to `swi1-zone-a-5` and `swi1-zone-a-6` and additionally connect to
  the dedicated AI fabric switch `swai-zone-a-1` (RDMA backend network).

Per zone, **8 of the 16 compute servers** live in one rack (e.g. `cn-zone-a-{1..8}` in
`RZ01-1-11`), the other 8 in a peer rack (`cn-zone-a-{9..16}` in `RZ01-1-10`). The four `sn-*`
storage servers are split the same way (2+2 across the same two racks). Peer-rack dual-homing
provides rack-level failure isolation for the zone's critical services.

### Mgmt Node OOB Links

In addition to the in-band links, mgmt nodes have 10G links to both OOB `swo2-<zone>-x` switches
(required for `FeDHCP` leasing IPs to BMCs).

## 5. Upstream

Each zone has **two dedicated upstream routers**:

* `rtr-zone-a-1/2` in `RZ01-1-12`,
* `rtr-zone-b-1/2` in `RZ01-3-12`,
* `rtr-zone-c-1/2` in `RZ01-4-9`.

Both routers run on the same Supermicro AS-2015CS-TNR hardware model as the mgmt servers and use the
same FRR/BGP stack as the rest of the landscape. Their host role is `rtr` (type-offset `0`).

The shared site rack **`RZ01-2-6`** hosts:

* Border inband leafs and spines (`border-leaf-1..2`, `border-spine-1..3`),
* Transit leafs (`transit-leaf-1..2`),
* OOB core (`oob-core-1..2`) and upstream OOB peering switches (`oob-upstream-1..4`),
* The AI-fabric switch (`swai-zone-a-1`) and the inband leaf `swi1-zone-a-6`.

```
   rtr-zone-{a,b,c}-1 ──┐
                        ├──> border-leaf-{1,2} (RZ01-2-6) ──> corporate WAN backbone
   rtr-zone-{a,b,c}-2 ──┘
```

> The exact per-router BGP sessions with the WAN backbone, the AS numbers used upstream of our
> fabric, and the transit providers are intentionally **out of scope** for this document.

## 6. Bill of Materials

Per zone totals (servers):

| Model                          | Role                 | zone-a | zone-b | zone-c |
|--------------------------------|----------------------|------:|------:|------:|
| AS-2015CS-TNR (Management)     | mgmt                 | 3     | 3     | 3     |
| AS-2015CS-TNR (Router)         | rtr                  | 2     | 2     | 2     |
| AS-2015CS-TNR (Storage Head)   | jn                   | 4     | –     | –     |
| SYS-222H-TN (Compute)          | cn                   | 16    | 16    | 16    |
| AS-2115HS-TNR (Storage)        | sn                   | 4     | 4     | 4     |
| SYS-A22GA-NBRT (NVIDIA B200)   | ai                   | 4     | –     | –     |
| **Subtotal servers**           |                      | **33**| **25**| **25**|

Per zone totals (other equipment):

| Model                          | Role                 | zone-a | zone-b | zone-c |
|--------------------------------|----------------------|------:|------:|------:|
| JBOD SC826B 12-drive           | jbod                 | 32    | –     | –     |
| Avocent ACS8016DAC-404         | console              | 1     | 1     | 1     |

Per zone totals (switches):

| Model                          | Role                 | zone-a | zone-b | zone-c |
|--------------------------------|----------------------|------:|------:|------:|
| Edgecore AS7726-32X            | inband leaf (swi1)   | 8     | 4     | 4     |
| Edgecore AS7726-32X            | inband spine (swi2)  | 2     | 2     | 2     |
| Edgecore AS4625-54T            | OOB leaf (swo1)      | 3     | 2     | 2     |
| Edgecore AS5835-54X            | OOB spine (swo2)     | 2     | 2     | 2     |
| NVIDIA SN5600                  | AI RDMA leaf         | 1     | –     | –     |
| **Subtotal**                   |                      | **16**| **10**| **10**|

Shared site equipment in RZ01-2-6 (names anonymized):

| Device              | Role                              | Model                 |
|---------------------|-----------------------------------|-----------------------|
| border-leaf-1..2    | Border inband leaf                | Edgecore AS7726-32X   |
| border-spine-1..3   | Border inband spine               | Edgecore AS7726-32X   |
| transit-leaf-1      | Transit leaf                      | Edgecore AS7726-32X   |
| transit-leaf-2      | Transit leaf                      | Edgecore AS5835-54X   |
| oob-core-1..2       | OOB core                          | Edgecore AS5835-54X   |
| oob-upstream-1..4   | OOB upstream                      | Edgecore AS4630-54TE  |

## 7. IP / ASN Reference

* IPv6 underlay: one /48 per zone, allocated from a larger block. For illustration, in this document
  we use the RFC 3849 documentation range and denote the zones as `2001:db8:a::/48` (zone-a),
  `2001:db8:b::/48` (zone-b), `2001:db8:c::/48` (zone-c).
* Host addressing: each host has a /64 prefix; its first address is assigned as the host's /128
  loopback.
* Kubernetes service prefix: one /112 per management cluster.
* Kubernetes pod prefix: one /112 per node, carved out of that node's host /64.
* BGP:
  * Server side: `AS = 4200000000 + <type-offset>×1000 + <index>` (table in §3).
  * Switch side (inband): offsets 4 (leaf `swi1`) and 5 (spine `swi2`).
  * All peerings are eBGP (`remote-as external`), IPv6 unnumbered, ECMP-enabled.
  * Hosts advertise their assigned /64 host prefix. Management nodes additionally advertise
    role-specific external API and service prefixes.
