require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'MedoraModelDownload'
  s.version        = package['version']
  s.summary        = 'Signed-manifest model download and lifecycle for Medora AI'
  s.description    = 'Background chunked download with per-chunk and whole-file SHA-256 verification, Ed25519 signed manifests, atomic install, rollback, and revocation.'
  s.license        = 'UNLICENSED'
  s.author         = 'Medora AI'
  s.homepage       = 'https://medora.ai'
  s.platforms      = { :ios => '18.0' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,swift}"
end
