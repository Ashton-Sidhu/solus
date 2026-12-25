# Appended to the isolated production Podfile. Let Xcode schedule Metro and
# Hermes alongside the pods, then copy their output before signing the app.
post_integrate do |installer|
  project = installer.aggregate_targets.map(&:user_project).compact.first
  app = project.targets.find { |target| target.name == 'Solus' }
  embed = app.shell_script_build_phases.find { |phase| phase.name == 'Bundle React Native code and images' }
  bundle = project.new_aggregate_target('SolusBundle', [], :ios, app.deployment_target)
  app.add_dependency(bundle)
  compile = bundle.new_shell_script_build_phase('Compile production JavaScript')
  compile.always_out_of_date = '1'
  compile.shell_script = <<~'SH' + embed.shell_script
    set -e
    export PODS_ROOT="$SRCROOT/Pods"
    export UNLOCALIZED_RESOURCES_FOLDER_PATH=SolusBundle
    mkdir -p "$CONFIGURATION_BUILD_DIR/SolusBundle"
    rm -rf "$CONFIGURATION_BUILD_DIR/SolusBundle/assets"
  SH
  embed.shell_script = <<~'SH'
    set -e
    from="$CONFIGURATION_BUILD_DIR/SolusBundle"
    to="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
    test -s "$from/main.jsbundle"
    rm -rf "$to/assets"
    ditto "$from" "$to"
  SH
  project.save
end
