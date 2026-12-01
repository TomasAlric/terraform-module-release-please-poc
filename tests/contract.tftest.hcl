variables {
  cluster_name = "reference"
}

run "defaults" {
  command = plan
  assert {
    condition     = output.cluster.name == "reference" && output.cluster.version == "1.31" && output.cluster.bottlerocket_version == "1.24.0" && output.cluster.architecture == "x86_64" && output.cluster.capacity_type == "ON_DEMAND" && length(output.cluster.addons) == 0 && length(output.cluster.tags) == 0
    error_message = "O contrato default mudou."
  }
}

run "custom_contract" {
  command = apply
  variables {
    cluster_name         = "custom"
    cluster_version      = "1.32"
    bottlerocket_version = "1.25.0"
    architecture         = "arm64"
    capacity_model       = "SPOT"
    addons               = { dns = "v1" }
    addon_channels       = { dns = "custom" }
    addon_owners         = { dns = "custom" }
    tags                 = { env = "reference" }
  }
  assert {
    condition     = output.cluster.addon_channels["dns"] == "custom" && output.cluster.addon_owners["dns"] == "custom" && output.cluster.name == "custom" && output.cluster.version == "1.32" && output.cluster.bottlerocket_version == "1.25.0" && output.cluster.architecture == "arm64" && output.cluster.capacity_type == "SPOT" && output.cluster.addons == tomap({ dns = "v1" }) && output.cluster.tags == tomap({ env = "reference" })
    error_message = "A configuração aplicada diverge dos inputs."
  }
}

run "invalid_cluster_name" {
  command = plan
  variables {
    cluster_name = "Invalid"
  }
  expect_failures = [var.cluster_name]
}

run "invalid_cluster_version" {
  command = plan
  variables {
    cluster_version = "latest"
  }
  expect_failures = [var.cluster_version]
}

run "invalid_bottlerocket_version" {
  command = plan
  variables {
    bottlerocket_version = "edge"
  }
  expect_failures = [var.bottlerocket_version]
}

run "invalid_architecture" {
  command = plan
  variables {
    architecture = "x86"
  }
  expect_failures = [var.architecture]
}

run "invalid_capacity_type" {
  command = plan
  variables {
    capacity_model = "AUTO"
  }
  expect_failures = [var.capacity_model]
}

run "invalid_addons" {
  command = plan
  variables {
    addons = { dns = "" }
  }
  expect_failures = [var.addons]
}

run "invalid_tags" {
  command = plan
  variables {
    addon_channels = { dns = "custom" }
    addon_owners   = { dns = "custom" }
    tags           = { "" = "custom" }
  }
  expect_failures = [var.tags]
}

run "invalid_trailing_hyphen" {
  command = plan
  variables {
    cluster_name = "reference-"
  }
  expect_failures = [var.cluster_name]
}

run "arm_on_demand" {
  command = plan
  variables {
    architecture = "arm64"
  }
  assert {
    condition     = output.cluster.architecture == "arm64" && output.cluster.capacity_type == "ON_DEMAND"
    error_message = "ARM deve funcionar com capacidade sob demanda."
  }
}

run "invalid_padded_version" {
  command = plan
  variables {
    cluster_version = "01.31"
  }
  expect_failures = [var.cluster_version]
}

run "dns_label_starting_with_digit" {
  command = plan
  variables {
    cluster_name = "3-zone"
  }
  assert {
    condition     = output.cluster.name == "3-zone"
    error_message = "O contrato deve preservar um nome DNS iniciado por dígito."
  }
}

run "build_metadata" {
  command = plan
  variables {
    bottlerocket_version = "1.24.0+build.3"
  }
  assert {
    condition     = output.cluster.bottlerocket_version == "1.24.0+build.3"
    error_message = "Preserve the exact Bottlerocket version."
  }
}

run "prerelease" {
  command = plan
  variables {
    bottlerocket_version = "1.24.0-rc.1+build.3"
  }
  assert {
    condition     = output.cluster.bottlerocket_version == "1.24.0-rc.1+build.3"
    error_message = "Preserve the exact Bottlerocket version."
  }
}

run "oci_architecture_alias" {
  command = plan
  variables {
    architecture = "amd64"
  }
  assert {
    condition     = output.cluster.architecture == "x86_64"
    error_message = "OCI amd64 must resolve to the canonical x86_64 contract."
  }
}

run "normalized_addon_metadata" {
  command = plan
  variables {
    addons         = { " dns " = " v1 " }
    addon_channels = { " dns " = " stable " }
    addon_owners   = { " dns " = " platform " }
  }
  assert {
    condition     = output.cluster.addons["dns"] == "v1" && output.cluster.addon_channels["dns"] == "stable" && output.cluster.addon_owners["dns"] == "platform"
    error_message = "Addon metadata keys and values must be trimmed."
  }
}

run "default_maintenance_window" {
  command = plan
  assert {
    condition     = output.cluster.maintenance_window == "sun:03:00-sun:04:00"
    error_message = "Default maintenance window must be preserved."
  }
}

run "invalid_maintenance_window" {
  command = plan
  variables {
    maintenance_window = "anytime"
  }
  expect_failures = [var.maintenance_window]
}
