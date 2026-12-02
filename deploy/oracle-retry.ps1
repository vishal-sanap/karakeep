<#
  Keeps asking Oracle Cloud for an Always Free Ampere VM until capacity frees up.

  Prerequisites (once):
    1. Install the OCI CLI:   pip install oci-cli   (or the Windows installer from Oracle's docs)
    2. Run:                   oci setup config
       Accept the defaults and let it create an API key. Then, in the Oracle console, go to
       Profile (top right) -> My profile -> API keys -> Add API key -> Paste public key, and paste
       the contents of ~/.oci/oci_api_key_public.pem.
    3. Create a network: Networking -> Virtual cloud networks -> Start VCN Wizard ->
       "Create VCN with Internet Connectivity". Then add ingress rules for TCP 80 and 443
       (source 0.0.0.0/0) to its public subnet's security list.
    4. Have an SSH key:       ssh-keygen -t ed25519   (creates ~/.ssh/id_ed25519.pub)

  Run:
    powershell -ExecutionPolicy Bypass -File deploy\oracle-retry.ps1
  Optional: -Ocpus 2 -MemoryGb 12 -IntervalSeconds 90 -SshKey C:\path\to\key.pub

  Stays inside the Always Free limits (up to 4 OCPU / 24 GB of A1, 200 GB of block storage),
  and stops if an A1 instance already exists, so it never creates a second one.
#>
param(
  [int]$Ocpus = 1,
  [int]$MemoryGb = 6,
  [int]$IntervalSeconds = 90,
  [string]$SshKey = "$HOME\.ssh\id_ed25519.pub",
  [string]$Name = "unfold"
)

$ErrorActionPreference = "Stop"
$Shape = "VM.Standard.A1.Flex"

# Keep a log so progress can be checked from anywhere: Get-Content ~\oracle-retry.log -Tail 5
Start-Transcript -Path "$HOME\oracle-retry.log" -Append | Out-Null

function Invoke-Oci {
  # Returns @{ ok; text } and never throws, so the loop can inspect errors.
  param([string[]]$OciArgs)
  # PowerShell 5.1 turns any stderr line (even an OCI warning) into an error, so keep stderr in a file.
  $ErrorActionPreference = "Continue"
  $errFile = [System.IO.Path]::GetTempFileName()
  $out = (& oci @OciArgs 2> $errFile | Out-String)
  $ok = ($LASTEXITCODE -eq 0)
  $err = Get-Content $errFile -Raw -ErrorAction SilentlyContinue
  Remove-Item $errFile -ErrorAction SilentlyContinue
  if ($ok) { return @{ ok = $true; text = $out } }
  return @{ ok = $false; text = "$out`n$err" }
}

function Get-Json {
  param([string[]]$OciArgs)
  $r = Invoke-Oci $OciArgs
  if (-not $r.ok) { throw "oci $($OciArgs -join ' ') failed:`n$($r.text)" }
  return $r.text | ConvertFrom-Json
}

if (-not (Get-Command oci -ErrorAction SilentlyContinue)) { throw "OCI CLI not found. Install it with: pip install oci-cli" }
if (-not (Test-Path $SshKey)) { throw "SSH public key not found at $SshKey. Create one with: ssh-keygen -t ed25519" }
if ($Ocpus -gt 4 -or $MemoryGb -gt 24) { throw "Stay within the free limits: at most 4 OCPU and 24 GB." }

# Tenancy OCID from the CLI config; the root compartment shares it.
$configPath = "$HOME\.oci\config"
if (-not (Test-Path $configPath)) { throw "No $configPath. Run: oci setup config" }
$tenancy = (Select-String -Path $configPath -Pattern '^\s*tenancy\s*=\s*(\S+)' | Select-Object -First 1).Matches[0].Groups[1].Value
Write-Host "Compartment (root): $($tenancy.Substring(0,30))..."

# Don't create a second A1 instance.
$existing = (Get-Json @("compute","instance","list","--compartment-id",$tenancy,"--all")).data |
  Where-Object { $_.shape -eq $Shape -and $_."lifecycle-state" -notin @("TERMINATED","TERMINATING") }
if ($existing) {
  Write-Host "An A1 instance already exists: $($existing[0].'display-name') ($($existing[0].'lifecycle-state')). Nothing to do."
  exit 0
}

$ads = (Get-Json @("iam","availability-domain","list","--compartment-id",$tenancy)).data | ForEach-Object { $_.name }
Write-Host "Availability domains: $($ads -join ', ')"

$image = (Get-Json @("compute","image","list","--compartment-id",$tenancy,
  "--operating-system","Canonical Ubuntu","--operating-system-version","24.04",
  "--shape",$Shape,"--sort-by","TIMECREATED","--sort-order","DESC","--limit","1")).data[0]
if (-not $image) { throw "No Ubuntu 24.04 image for $Shape found." }
Write-Host "Image: $($image.'display-name')"

$subnets = (Get-Json @("network","subnet","list","--compartment-id",$tenancy)).data |
  Where-Object { $_."prohibit-public-ip-on-vnic" -ne $true }
if (-not $subnets) { throw "No public subnet found. Create one with the VCN wizard (see the top of this script)." }
$subnet = $subnets[0]
Write-Host "Subnet: $($subnet.'display-name')"

# PowerShell 5.1 mangles JSON passed to native programs, so hand it over as a file.
$shapeFile = Join-Path $env:TEMP "unfold-shape-config.json"
Set-Content -Path $shapeFile -Encoding ascii -Value ("{""ocpus"": $Ocpus, ""memoryInGBs"": $MemoryGb}")

Write-Host "`nAsking for $Shape with $Ocpus OCPU / $MemoryGb GB every $IntervalSeconds s. Ctrl+C to stop.`n"
$attempt = 0
while ($true) {
  foreach ($ad in $ads) {
    $attempt++
    $stamp = Get-Date -Format "HH:mm:ss"
    $r = Invoke-Oci @("compute","instance","launch",
      "--compartment-id",$tenancy,"--availability-domain",$ad,
      "--shape",$Shape,"--shape-config","file://$shapeFile",
      "--image-id",$image.id,"--subnet-id",$subnet.id,"--assign-public-ip","true",
      "--ssh-authorized-keys-file",$SshKey,"--display-name",$Name)

    if ($r.ok) {
      $instance = ($r.text | ConvertFrom-Json).data
      Write-Host "[$stamp] Got it on attempt $attempt. Instance is starting..." -ForegroundColor Green
      [console]::beep(880, 400)
      for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 10
        $vnics = (Get-Json @("compute","instance","list-vnics","--instance-id",$instance.id)).data
        if ($vnics -and $vnics[0]."public-ip") {
          Write-Host "`nPublic IP: $($vnics[0].'public-ip')" -ForegroundColor Green
          Write-Host "Connect with: ssh ubuntu@$($vnics[0].'public-ip')"
          exit 0
        }
      }
      Write-Host "Instance created; find its public IP in the console (Compute -> Instances)."
      exit 0
    }

    if ($r.text -match "Out of host capacity|Out of capacity") {
      Write-Host "[$stamp] #$attempt $ad : out of capacity"
    } elseif ($r.text -match "TooManyRequests|429") {
      Write-Host "[$stamp] #$attempt rate-limited, backing off"
      Start-Sleep -Seconds ($IntervalSeconds * 2)
    } elseif ($r.text -match "LimitExceeded") {
      Write-Host "[$stamp] Free-tier limit reached (an A1 instance may already exist). Stopping." -ForegroundColor Yellow
      Write-Host $r.text
      exit 1
    } else {
      Write-Host "[$stamp] Unexpected error, stopping:" -ForegroundColor Red
      Write-Host $r.text
      exit 1
    }
  }
  Start-Sleep -Seconds $IntervalSeconds
}
