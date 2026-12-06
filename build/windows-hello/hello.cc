// Windows Hello is performed by the OS, with the Electron window owned by this
// same process. Never handles biometric data, a PIN, or the vault encryption key.
#include <windows.h>
#include <node_api.h>
#include <userconsentverifierinterop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.UI.h>
#include <memory>
#include <string>

using namespace winrt::Windows::Foundation;
using namespace winrt::Windows::Security::Credentials::UI;

struct Request {
  napi_deferred deferred{};
  napi_async_work work{};
  HWND owner{};
  std::u16string message{u"Unlock InfinityKeys"};
  bool verified{};
};

static void VerifyOnWorker(napi_env, void* data) noexcept {
  auto& request = *static_cast<Request*>(data);
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    struct Apartment { ~Apartment() { winrt::uninit_apartment(); } } apartment;
    DWORD pid = 0;
    if (!GetWindowThreadProcessId(request.owner, &pid) || pid != GetCurrentProcessId()) return;
    if (UserConsentVerifier::CheckAvailabilityAsync().get() != UserConsentVerifierAvailability::Available) return;
    const auto factory = winrt::get_activation_factory<UserConsentVerifier, IUserConsentVerifierInterop>();
    const std::wstring wide(request.message.begin(), request.message.end());
    const winrt::hstring message{wide.c_str()};
    IAsyncOperation<UserConsentVerificationResult> verification{nullptr};
    winrt::check_hresult(factory->RequestVerificationForWindowAsync(request.owner,
      reinterpret_cast<HSTRING>(winrt::get_abi(message)),
      winrt::guid_of<decltype(verification)>(), winrt::put_abi(verification)));
    request.verified = verification.get() == UserConsentVerificationResult::Verified;
  } catch (...) {
    // Includes unavailable APIs, OS policy, and unsupported Windows versions.
    request.verified = false;
  }
}

static void Complete(napi_env env, napi_status status, void* data) {
  std::unique_ptr<Request> request{static_cast<Request*>(data)};
  napi_value result;
  if (napi_get_boolean(env, status == napi_ok && request->verified, &result) == napi_ok) {
    napi_resolve_deferred(env, request->deferred, result);
  }
  napi_delete_async_work(env, request->work);
}

static napi_value Verify(napi_env env, napi_callback_info info) {
  napi_value args[2]{}, promise, label;
  size_t argc = 2;
  uint64_t handle{};
  bool lossless = false;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok ||
      argc < 1 || napi_get_value_bigint_uint64(env, args[0], &handle, &lossless) != napi_ok ||
      !handle || !lossless || static_cast<uintptr_t>(handle) != handle) {
    napi_throw_type_error(env, nullptr, "An app window is required");
    return nullptr;
  }
  auto request = std::make_unique<Request>();
  request->owner = reinterpret_cast<HWND>(static_cast<uintptr_t>(handle));
  if (argc == 2) {
    char16_t buffer[160]{};
    size_t written = 0;
    if (napi_get_value_string_utf16(env, args[1], buffer, 160, &written) != napi_ok || !written) {
      napi_throw_type_error(env, nullptr, "A confirmation message must be text");
      return nullptr;
    }
    request->message.assign(buffer, written);
  }
  if (napi_create_promise(env, &request->deferred, &promise) != napi_ok ||
      napi_create_string_utf8(env, "InfinityKeys Windows Hello", NAPI_AUTO_LENGTH, &label) != napi_ok ||
      napi_create_async_work(env, nullptr, label, VerifyOnWorker, Complete, request.get(), &request->work) != napi_ok ||
      napi_queue_async_work(env, request->work) != napi_ok) {
    if (request->work) napi_delete_async_work(env, request->work);
    napi_throw_error(env, nullptr, "Windows Hello could not start");
    return nullptr;
  }
  request.release();
  return promise;
}

NAPI_MODULE_INIT() {
  const napi_property_descriptor verify = {"verify", nullptr, Verify, nullptr, nullptr, nullptr, napi_default, nullptr};
  if (napi_define_properties(env, exports, 1, &verify) != napi_ok) return nullptr;
  return exports;
}
