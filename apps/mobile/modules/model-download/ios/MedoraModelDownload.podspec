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
  # 16.4 = Expo SDK 58 / app deployment target; a higher pod target
  # fails CocoaPods resolution. The iOS 18 MedGemma floor is runtime-gated.
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
