Pod::Spec.new do |s|
  s.name           = 'ReallyYouKeys'
  s.version        = '0.1.0'
  s.summary        = 'ReallyYou identity key in the Secure Enclave'
  s.author         = 'Surafel Diriba'
  s.homepage       = 'https://github.com/DevSurafel/reallyyou'
  s.license        = 'AGPL-3.0-only'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
