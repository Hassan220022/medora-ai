require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'Medgemma'
  s.version        = package['version']
  s.summary        = 'Medora AI on-device MedGemma engine (LiteRT-LM) Expo module'
  s.description    = 'Serialized native bridge to LiteRT-LM for MedGemma 2 E4B. No cloud fallback, no PHI in logs.'
  s.author         = 'Medora AI'
  s.homepage       = 'https://medora.example.invalid'
  s.license        = { :type => 'Proprietary' }
  # 16.4 = Expo SDK 58 / app deployment target; a higher pod target
  # fails CocoaPods resolution. The iOS 18 MedGemma floor is runtime-gated.
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true
  s.source_files   = '**/*.swift'
  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  # LiteRTLM via Swift Package Manager, exact pin (PRD §3: no floating SPM
  # versions; PRD §4: LiteRT-LM >= 0.20.1 for MedGemma 2 E4B).
  # `spm_dependency` is provided by React Native's react_native_pods.rb
  # (RN >= 0.75) as a private top-level helper, hence `respond_to?(..., true)`;
  # guarded so `pod install` still succeeds (with the
  # adapter reporting runtime_failure) if the helper is unavailable, in
  # which case apps/mobile/plugins/withMedoraNative.js adds the same
  # package to the Xcode project instead. Exactly one of the two paths
  # must be active in a release build — verify at the device spike that
  # the LiteRTLM product links into this target on EAS (PRD §4), including
  # the repository URL and the exact 0.20.1 tag spelling.
  if respond_to?(:spm_dependency, true)
    spm_dependency(
      s,
      url: 'https://github.com/google-ai-edge/LiteRT-LM',
      requirement: { kind: 'exactVersion', version: '0.20.1' },
      products: ['LiteRTLM']
    )
  end
end
