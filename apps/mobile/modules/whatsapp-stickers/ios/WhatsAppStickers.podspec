Pod::Spec.new do |s|
  s.name           = 'WhatsAppStickers'
  s.version        = '1.0.0'
  s.summary        = 'Hands animated sticker packs to WhatsApp'
  s.description    = 'Expo module that registers sticker packs with WhatsApp (iOS pasteboard hand-off, Android ContentProvider).'
  s.author         = 'Sticker Studio'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '15.1'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
