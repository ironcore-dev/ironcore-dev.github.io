# CAPI-based MachinePool Lifecycle

This page describes MachinePool lifecycle management for [Cluster API](https://cluster-api.sigs.k8s.io/)
(CAPI) based cluster setups. The generic drain primitive it relies on the taint-based eviction that
works independently of CAPI and is documented in [Machine Eviction](/iaas/architecture/machine-eviction).

A CAPI compute node backs an IronCore `MachinePool`, and the IronCore VMs of that pool run on it.
So when CAPI replaces or deletes such a node for instance during a rolling upgrade or scale-down, 
deleting it while those VMs are still running would drop their workloads. This
controller holds the node deletion until the pool has been drained.

It builds directly on the [Machine Eviction](/iaas/architecture/machine-eviction) mechanism:
draining is performed by tainting the `MachinePool` with a `NoExecute` maintenance taint and waiting
for the eviction to complete.

The `pool-lifecycle-controller` reconciles the external CAPI `Machine` together with IronCore
`MachinePool` and `Machine` resources. It uses the CAPI `Machine`'s `status.nodeRef.name` as the
`MachinePool` name. The Kubernetes node name must therefore be identical to the `MachinePool` name.
If no `MachinePool` with that name exists when deletion begins, the controller treats the pool as
already drained and releases the node deletion without evicting any VMs.

## The Pre-Drain Hook

CAPI supports [pre-drain lifecycle hooks](https://cluster-api.sigs.k8s.io/reference/api/labels-and-annotations.html?highlight=pre-drain.delete.hook.machine.cluster.x-k8s.io#supported-annotations):
an annotation on a CAPI `Machine` that pauses deletion before the node is drained until the
annotation is removed. The controller uses this to interpose IronCore eviction.

For every CAPI `Machine` matching the configured selector, the controller ensures two things while
the machine is alive:

```yaml
metadata:
  finalizers:
    - maintenance.ironcore.dev/machinepool-cleanup
  annotations:
    pre-drain.delete.hook.machine.cluster.x-k8s.io/ironcore-maintenance: ironcore-maintenance
```

- The **finalizer** keeps the controller in the loop when the CAPI `Machine` is deleted, so it can
  run its cleanup before the object disappears.
- The **pre-drain hook** blocks CAPI from draining and removing the node until the controller
  clears it.

Which CAPI `Machine`s are managed is restricted by the `--capi-machine-selector` label selector
(empty selects all).

## Lifecycle Flow

When CAPI decides to delete a `Machine` (setting its `deletionTimestamp`), it stalls at the
pre-drain hook and the controller takes over:

1. The controller resolves the `MachinePool` from the CAPI `Machine`'s `status.nodeRef.name`.
2. It ensures the maintenance taints on that `MachinePool`, adding both effects under the key
   `maintenance.ironcore.dev`:

   ```yaml
   spec:
     taints:
       - key: maintenance.ironcore.dev
         effect: NoSchedule
       - key: maintenance.ironcore.dev
         effect: NoExecute
   ```

   `NoSchedule` stops new machines from landing on the pool while it is draining; `NoExecute`
   triggers [eviction](/iaas/architecture/machine-eviction) of every bound `Machine` that does
   not tolerate the taint.
3. It checks whether any non-tolerating `Machine` resources are still bound to the pool. As long
   as some remain, it **holds the pre-drain hook** and waits for the eviction to progress. The
   node stays up while VMs shut down gracefully.
4. Once no non-tolerating `Machine` resources remain bound to the pool, the controller **removes
   the pre-drain hook**, allowing CAPI to drain the Kubernetes node and delete it. `Machine`
   resources that tolerate the maintenance taint are not evicted.
5. After CAPI has removed its own `Machine` finalizer, the controller **deletes the `MachinePool`**
   object.
6. Finally, it removes its own finalizer from the CAPI `Machine`, letting the object be garbage
   collected.

If a CAPI `Machine` has no `status.nodeRef` (it never became a node), there is nothing to drain: the
controller simply clears the pre-drain hook and its finalizer.


## Relationship to Eviction and Health

The `pool-lifecycle-controller` is the automation layer that turns an infrastructure-level node
deletion into an ordered IronCore drain. It builds on
[Machine Eviction](/iaas/architecture/machine-eviction) and is complementary to
[MachinePool Health](/iaas/architecture/machine-pool-health):

- [Machine Eviction](/iaas/architecture/machine-eviction) provides the `NoExecute` taint semantics
  and the per-`Machine` graceful shutdown that the controller drives.
- [MachinePool Health](/iaas/architecture/machine-pool-health) independently provides the pool
  status the broader system relies on. The `pool-lifecycle-controller` reacts to *planned* CAPI
  node deletions, not to a pool becoming unhealthy on its own.
