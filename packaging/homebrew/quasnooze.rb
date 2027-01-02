# Homebrew formula template for Quasnooze (#338)
# STATUS: TEMPLATE — replace PLACEHOLDER_SHA256_UPDATE_ON_SIGNED_RELEASE
# with the SHA-256 digest of a verified release tarball before submitting
# to homebrew-core or a tap.
class Quasnooze < Formula
  desc "Local-first personal AI assistant with visible permissions and read-back verification"
  homepage "https://github.com/Quasynvo/Quasnooze"
  url "https://registry.npmjs.org/quasnooze/-/quasnooze-1.1.2.tgz"
  sha256 "PLACEHOLDER_SHA256_UPDATE_ON_SIGNED_RELEASE"
  license "MIT"

  depends_on "node@22"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    assert_match "Quasnooze", shell_output("#{bin}/quasnooze --help")
  end
end
