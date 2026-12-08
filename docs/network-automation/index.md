# Network Automation

The IronCore project provides a robust framework for automating network management tasks. It leverages
a Kubernetes-based architecture to streamline the deployment, configuration, and monitoring of network devices.

## Key Features
- **Device Discovery**: Automatically discover network devices.
- **Provisioning**: Automate the provisioning of network devices.
- **Configuration Management**: Manage and apply configurations across multiple devices.

## Getting Started

The IronCore project supports different vendors and approaches through dedicated projects. Below are some of the key components:

- [fabric](https://github.com/ironcore-dev/fabric): An immutable config approach to switch automation. Currently SONiC-focused but extensible to other vendors.
- [network-operator](https://wireapi.dev/): A Cisco-centric approach for Cisco NX-OS and IOS-XR, Nokia SR-Linux, and OpenConfig compatible devices.
- [sonic-operator](https://ironcore.dev/sonic-operator/): Provisioning tool that uses ZTP (Zero Touch Provisioning) to install software on a switch device.
