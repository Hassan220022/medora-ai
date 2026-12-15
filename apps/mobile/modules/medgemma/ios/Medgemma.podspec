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
  # THIS IS THE ONLY iOS LINK PATH. RN's spm_dependency (react_native_pods.rb,
  # present since RN 0.75; verified in RN 0.88 scripts/cocoapods/spm.rb)
  # adds the LiteRTLM product to THIS pod target in the Pods project, and
  # s.static_framework = true merges it into libMedgemma.a, which the app
  # links once. Do NOT also add LiteRTLM to the app target (config-plugin
  # pbxproj patch did exactly that -> 898 duplicate symbols, EAS 2026-12-16;
  # patch removed from plugins/withMedoraNative.js).
  # Guarded only so podspec evaluation outside RN does not crash; in a real
  # Expo/RN build the helper always exists, and without it `import LiteRTLM`
  # fails loudly at compile time rather than silently mislinking.
  if respond_to?(:spm_dependency, true)
    spm_dependency(
      s,
      url: 'https://github.com/google-ai-edge/LiteRT-LM',
      requirement: { kind: 'exactVersion', version: '0.20.1' },
      products: ['LiteRTLM']
    )
  end
end
